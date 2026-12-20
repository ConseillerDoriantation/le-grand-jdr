// Outils sans DOM pour la composition runique. La simulation et le clic
// empruntent le même chemin ; les effets restent calculés par spells-calc.
import { _esc } from '../../shared/html.js';
import { _cellInShape, _zoneCellCount } from '../../shared/spell-zones.js';
import { signedNumber } from '../../shared/format.js';
import { SPELL_COST_ROWS, spellRuneCost, runeStackCost, spellRuneQuote } from '../../shared/spell-system.js';
import { ACTION_RUNE } from '../../shared/spell-sheet-lines.js';
import { activeRuneCombos } from '../../shared/spell-combos.js';
import { LEGACY_RUNES, isRuneV2, recipeRunes } from '../../shared/rune-forge.js';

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
  Vitalité: ['#63d6a4','M12 20 4 12C-2 5 7 0 12 6c5-6 14-1 8 6zM7 11h3l2-3 2 6 1-3h2'],
  Mobilité: ['#5fc4ee','M3 7h10M6 12h15m-5-5 5 5-5 5M3 17h7'],
  Lien: ['#90a8fb','M9 8 6 11a5 5 0 0 0 7 7l3-3M8 9l3-3a5 5 0 0 1 7 7l-3 3m-6-1 6-6'],
  Écho: ['#bd95e7','M5 10v4m4-8v12m4-15v18m4-15v12m4-8v4'],
  Altération: ['#e1ba76','M4 8h16l-5-5m5 13H4l5 5M12 5v6m0 2v6'],
  Ancrage: ['#74c5c6','M12 3a6 6 0 0 0-5 9l5 7 5-7a6 6 0 0 0-5-9ZM12 7a2 2 0 1 0 0 4 2 2 0 1 0 0-4ZM4 21h16'],
  Sacrifice: ['#f68c8c','M12 2c1 4 7 9 7 13a7 7 0 0 1-14 0C5 11 11 6 12 2ZM9 15h6'],
};

export const RUNE_META = SPELL_COST_ROWS.filter(r => r.key !== '__noyau').map(r => ({
  nom:r.key, v2:!!r.v2, icon:r.icon, family:r.family, color:symbols[r.key]?.[0] || 'var(--action-text)',
  path:symbols[r.key]?.[1] || '', effet:symbols[r.key]?.[2] || r.effect,
}));
export const runeMeta = name => RUNE_META.find(r => r.nom === name) || (LEGACY_RUNES.includes(name) ? {
  nom:name, path:symbols[name][1], color:symbols[name][0], effet:'Ancienne recette',
} : null);

export const RUNE_GROUPS = { power:'Puissance et protection', range:'Portée et cibles', support:'Soutien et contrôle', meta:'Durée et activation' };

// Une icône choisie par le joueur gagne toujours. Sinon le symbole le plus
// présent dans la recette est identique à celui du sélecteur de runes.
export function spellEmblem(s, action) {
  const icon = String(s.icon || '').trim();
  if (icon) return _esc(icon);
  const counts = new Map();
  for (const rune of recipeRunes(s)) counts.set(rune, (counts.get(rune) || 0) + 1);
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
  if (!runeMeta(name)) return null;
  if (delta > 0 && LEGACY_RUNES.includes(name)) return null;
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

// Les rangs sans effet ne sont pas facturés à l'édition. On laisse les anciennes
// compositions intactes et les bonus propres aux invocations/états progressent.
export function runeCeilingReason(name, counts, spell, matrices) {
  const rank = counts[name] || 0;
  if (!rank) return '';
  if (name === ACTION_RUNE) return 'Un seul Déclenchement. Choisis Réaction ou Action bonus dans les effets.';
  if (!['Chance', 'Protection', 'Concentration'].includes(name)) return '';
  const active = activeRuneCombos(spell, matrices);
  if (name === 'Concentration') {
    if (active.has('sort_suspendu')) return 'Le sort est stocké sans jet de concentration. Durée prolonge sa réserve.';
    if (rank >= 4) return 'Le maintien a déjà atteint sa difficulté minimale (DD 5).';
  }
  if (counts.Invocation) return '';
  if (name === 'Chance' && !(counts.Enchantement && spell.enchantMode === 'etat')) {
    if (active.has('coup_chance')) return 'Coup de chance donne une seule relance, quel que soit le rang.';
    if (rank >= 3) return 'Chance est au maximum : critique sur 17 à 20.';
  }
  if (name === 'Protection' && rank >= 3 && !active.has('regeneration')) {
    if (active.has('bouclier_reactif')) return 'Le bouclier peut déjà bloquer une attaque de boss.';
    if (active.has('drain')) return 'Le Drain récupère déjà 100 % des PV retirés, dans la limite de la frappe de base.';
  }
  return '';
}

export function exchangeRune(counts, types, from, to, limit) {
  if (from === to) return null;
  const less = runeStep(counts, types, from, -1);
  return less && runeStep(less.counts, less.types, to, 1, limit);
}

// Une correction de texte ne change pas un coût que le MJ a choisi de garder.
// Les zéros de l’éditeur et l’ordre de saisie n’altèrent pas la recette.
export function recipeKey(cores, counts, resource) {
  const ranks = Object.keys(counts).filter(k => counts[k] > 0).sort().map(k => [k,counts[k]]);
  return JSON.stringify([cores, ranks, resource]);
}

export function compositionCosts(hasCore, counts, resource, costOf = spellRuneCost) {
  if (resource === 'none') return { parts:[], total:0 };
  const costs = hasCore ? { __noyau:1, ...counts } : counts;
  const parts = Object.entries(costs).filter(([,n]) => n > 0).map(([key, n]) => {
    const unit = costOf(key,resource);
    return { key, name:key === '__noyau' ? 'Noyau' : key, n, unit, cost:runeStackCost(unit, n) };
  });
  return { parts, total:parts.reduce((sum,p) => sum + p.cost, 0) };
}

// Le tarif enregistré fait foi, même si le MJ a changé son barème depuis.
// Ne détailler les prix des runes que si leur somme correspond au coût réel.
export function spellBaseCostLines(s, vm) {
  if (Number.isFinite(parseInt(s.pmOverride))) return [['Coût fixé par le MJ', vm.pmBase]];
  const runes = recipeRunes(s);
  const hasCore = !!(s.noyau || s.noyauTypeId || s.noyauTypeIds?.length);
  const saved = [['Coût de base', vm.pmBase]];
  if (s.designMode === 'classic' || !Array.isArray(runes) || (!hasCore && !runes.length)) return saved;
  const counts = Object.create(null);
  for (const k of runes) counts[k] = (counts[k] || 0) + 1;
  const quote = isRuneV2(s) && spellRuneQuote(s);
  const { parts, total } = compositionCosts(hasCore, counts, vm.resource);
  if (quote ? quote.total !== vm.pmBase || quote.base !== total || quote.resource !== vm.resource : total !== vm.pmBase) return saved;
  const equal = parts.length && parts.every(p => p.unit === parts[0].unit && p.cost === p.n * p.unit);
  const unit = equal && `${parts[0].unit} ${vm.resLabel}`;
  const lines = equal && runes.length + Number(hasCore) > 1
    ? [[hasCore ? `Noyau et ${runes.length} rune${runes.length > 1 ? 's' : ''} · ${unit} chacun` : `${runes.length} runes × ${unit}`, total]]
    : parts.map(p => [p.n > 1 ? `${p.name} × ${p.n}` : p.name, p.cost]);
  if (quote?.delta) {
    lines.push([quote.charges.map(q => q.label + ' ' + signedNumber(q.percent) + ' %').join(' · '), signedNumber(quote.delta)]);
  }
  return lines;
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

/**
 * Impact brut par cible, sans hypothèse sur l'armure, les résistances ni le critique.
 * La courbe donne le pourcentage de chances d'atteindre AU MOINS chaque seuil.
 * Pas de tirage ni de convolution non bornée en cours de saisie.
 */
export function impactForecast(formula, maximize = false) {
  const clean = String(formula ?? '').replace(/\s/g, '');
  if (/^\d+$/.test(clean) && Number.isSafeInteger(Number(clean))) {
    const fixed = Number(clean);
    return { min:fixed, max:fixed, mean:fixed, probability:[] };
  }
  const m = /^(\d+)d(\d+)([+-]\d+)?$/i.exec(clean);
  if (!m) return null;
  const n = Number(m[1]), faces = Number(m[2]), fixed = Number(m[3] || 0);
  const min = n + fixed, max = n * faces + fixed;
  if (!n || !faces || !Number.isSafeInteger(max) || !Number.isSafeInteger(min)) return null;
  if (maximize || min === max) return { min:max, max, mean:max, probability:[] };
  const result = { min, max, mean:min + (max - min) / 2, probability:[] };
  if (n > 40 || max - min > 800) return result;
  let distribution = [1];
  for (let die = 0; die < n; die++) {
    const next = new Float64Array(distribution.length + faces - 1);
    for (let i = 0; i < distribution.length; i++) {
      const weight = distribution[i] / faces;
      for (let side = 0; side < faces; side++) next[i + side] += weight;
    }
    distribution = next;
  }
  let p = 0;
  for (let i = distribution.length - 1; i >= 0; i--) {
    p += distribution[i];
    result.probability[i] = Math.min(1, p);
  }
  return result;
}
