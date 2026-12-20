// Rendu commun à l'index, au carnet et à la préparation des créatures.
import { _esc, _searchIncludes } from '../shared/html.js';
import { jsonClone } from '../shared/clone.js';
import { ensureAttackIds, CR_STATS } from '../shared/creature-rules.js';
import { creatureScore } from '../shared/bestiary-combat.js';
import { carnetRowIds, carnetSlotKeys, carnetHasValue, carnetIsCertain, carnetRelGuess } from '../shared/bestiary-carnet.js';
import { DAMAGE_RELATIONS } from '../shared/damage-profile.js';

const strokes = {
  star:'m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9Z',
  book:'M12 6Q6 3 2 5v14q4-2 10 1 6-3 10-1V5q-5-2-10 1v14',
  list:'M4 5h1m4 0h11M4 12h1m4 0h11M4 19h1m4 0h11',
  tiles:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  check:'m4 12 5 5L20 6',
  todo:'M5 5h14v14H5zM9 10h6m-6 4h4',
  hide:'M3 3l18 18M10 5q7-1 12 7l-3 4M6 6l-4 6q6 9 15 6m-8-8q-1 5 5 5',
  show:'M2 12Q12-3 22 12 12 27 2 12ZM9 12a3 3 0 1 0 6 0 3 3 0 0 0-6 0',
  more:'M5 12h.2M12 12h.2M19 12h.2',
  retry:'M3 4v6h6M3 10a9 9 0 1 1 2 8',
  next:'m9 6 6 6-6 6', back:'M20 12H4m7-7-7 7 7 7',
  plus:'M5 12h14M12 5v14', x:'M6 6l12 12M6 18 18 6',
  filter:'M3 6h4m4 0h10M7 4h4v4H7zM3 17h10m4 0h4m-8-2h4v4h-4z',
  levels:'M4 20v-4m6 4v-9m6 9V7m5 13V3',
  rank:'m3 9 9-5 9 5-9 5zM3 14l9 5 9-5',
  export:'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  edit:'M4 20l5-1L21 7l-4-4L5 15zM14 6l4 4',
  copy:'M9 9h11v12H9zM5 15H3V3h12v2',
  bin:'M3 6h18m-12 0V3h6v3m-10 0 1 15h12l1-15m-9 4v7m4-7v7',
  drag:'M9 5h.1M15 5h.1M9 12h.1M15 12h.1M9 19h.1M15 19h.1',
  image:'M3 4h18v16H3zM4 16l5-5 4 4 3-3 5 5M14 8h1',
  pin:'M12 22S4 14 4 10a8 8 0 1 1 16 0c0 4-8 12-8 12ZM9 10a3 3 0 1 0 6 0 3 3 0 0 0-6 0',
  guard:'M12 2 3 6v5q1 7 9 11 8-4 9-11V6Z',
  sword:'m8 16 1-4L18 3l3 0v4l-9 9-4 0Zm-3-3 6 6m-3-3-5 5',
  loot:'M3 7l9-4 9 4v10l-9 4-9-4zM3 7l9 4 9-4m-9 4v10',
  spell:'M12 2Q12 11 2 12q10 1 10 10 1-9 10-10Q13 11 12 2Z',
};

export function icon(name) {
  return `<svg class="bst-icon" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${name === 'more' || name === 'drag' ? 3 : 1.7}" stroke-linecap="round" stroke-linejoin="round"><path d="${strokes[name]}"/></svg>`;
}

const names = new Intl.Collator('fr', { sensitivity:'base', numeric:true });
// Les mêmes unités que dans le profil. Ne jamais arrondir une saisie invalide
// (par ex. une virgule dans la CA) ni confondre 0 et une caractéristique vide.
const scores = new Set(CR_STATS.map(([key]) => key));
export function summaryValue(field, raw, ranks) {
  const value = String(raw ?? '').trim();
  if (field === 'nom') return value.replace(/\s*[\r\n]+\s*/g,' ') || undefined;
  if (['type','environnement','description'].includes(field)) return value;
  if (field === 'rang') return ranks.find(r => String(r.id) === value)?.id;
  const size = field === 'tokenW' || field === 'tokenH';
  if (!scores.has(field) && !size && !['niveau','pvMax','pmMax','ca','vitesse','initiative','dangerositeXp'].includes(field)) return;
  if (!value) return scores.has(field) ? null : size ? 1 : 0;
  if (!/^-?\d+$/.test(value) || !Number.isSafeInteger(Number(value))) return;
  const n = Number(value);
  if (size && (n < 1 || n > 5)) return;
  return n >= 0 || field === 'initiative' ? n : undefined;
}

export function sortCreatures(items, order) {
  if (!['name','level','high'].includes(order)) return items;
  return items.slice().sort((a,b) => {
    if (order !== 'name') {
      const an = Number(a.niveau) || 0, bn = Number(b.niveau) || 0;
      const diff = (an && bn) ? (an - bn) * (order === 'high' ? -1 : 1) : Number(!an) - Number(!bn);
      if (diff) return diff;
    }
    return names.compare(a.nom || '', b.nom || '');
  });
}

// Anciennes fiches : les noms de capacités et d’objets étaient parfois de
// simples chaînes. Détacher les lignes modifiables du cache ; ne pas migrer
// les documents à la lecture ni décaler les emplacements du carnet.
export function editorCreature(source) {
  const local = { ...source };
  for (const field of ['armesNaturelles','traits','actions','butins']) {
    const value = source[field];
    if (value == null) continue;
    const rows = Array.isArray(value) ? jsonClone(value) : typeof value === 'string' && value.trim() ? [value] : [];
    local[field] = rows.map(row => row && typeof row === 'object' ? row : { nom:String(row ?? '') });
  }
  if (local.armesNaturelles) ensureAttackIds(local.armesNaturelles);
  return local;
}

export function withoutCreatureRow(rows, field, index) {
  const kept = jsonClone(rows);
  if (field === 'traits' || field === 'butins') {
    const ids = carnetRowIds(kept);
    kept.forEach((row,i) => { if (i > index) row.carnetId = ids[i]; });
  } else ensureAttackIds(kept);
  kept.splice(index,1);
  return kept;
}

// La reprise partielle ne change ni l’identité ni les récompenses déjà saisies.
export function copyCombat(target, model) {
  const result = { ...target };
  for (const [key] of CR_STATS) result[key] = creatureScore(model,key);
  const fields = ['ca','pvMax','pmMax','initiative','vitesse','tokenW','tokenH','niveau','rang',
    'armesNaturelles','attaques','actions','traits','immunites','resistances','absorptions',
    'faiblesses','formesAttaque','resistEtats'];
  for (const key of fields) {
    if (model[key] == null) delete result[key];
    else result[key] = jsonClone(model[key]);
  }
  return result;
}

// L’édition rapide ne doit jamais écraser une valeur calculée par les runes.
export function actionFieldPatch(action, field, raw) {
  const value = String(raw ?? '').trim();
  if (field === 'nom') return value ? { nom:value } : null;
  if (field === 'effet' || field === 'info') return { [field]:value };
  if (action.designMode !== 'classic') return null;
  if (field === 'actionMode') return ['action','action_bonus','reaction'].includes(value) ? { actionMode:value } : null;
  if (field === 'pm' && action.costResource === 'none') return null;
  if (field === 'portee' && (action.targetSelf || action.classicTarget === 'self')) return null;
  if (!['pm','portee','cooldownTurns'].includes(field) || !/^\d+$/.test(value) || Number(value) > 99) return null;
  return field === 'pm' ? { pm:Number(value), pmOverride:null } : { [field]:Number(value) };
}

// Les modèles de lignes ne traversent jamais la frontière entre deux recueils.
// On ne copie en profondeur que la ligne choisie, à l'ouverture de l'éditeur.
export function libraryRows(creatures, targetId, group, search = '') {
  const fields = group === 'traits' ? ['traits'] : group === 'spells' ? ['actions']
    : group === 'weapons' ? ['armesNaturelles'] : ['armesNaturelles','actions'];
  const candidates = [];
  for (const source of creatures) {
    if (source.id === targetId) continue;
    for (const field of fields) {
      if (!Array.isArray(source[field])) continue;
      source[field].forEach((row,index) => {
        if (!row?.nom || (search && !_searchIncludes([source.nom,row.nom,source.type].join(' '),search))) return;
        candidates.push({source,field,row,index});
      });
    }
  }
  return candidates;
}

export function copyAbility(row,field,id) {
  const copy = jsonClone(row);
  delete copy.carnetId;
  if (field !== 'traits') copy.id = id;
  if (field === 'armesNaturelles') delete copy.referenceSort;
  return copy;
}

function knownDefenses(entry, types) {
  const guesses = carnetRelGuess(entry);
  return DAMAGE_RELATIONS.flatMap(({key,name}) => {
    const known = types.filter(t => Array.isArray(guesses[key]) && guesses[key].includes(t.id));
    return known.length ? [{key:known[0].id,name,detail:known.map(t => t.label || t.id).join(', ')}] : [];
  });
}

export function playerTerms(creature, entry, types = []) {
  if (!entry) return '';
  const cells = entry.deductions ? carnetSlotKeys(creature)
    .filter(cell => cell.scope === 'ded').map(cell => entry.deductions[cell.key]) : [];
  const guesses = entry.relGuess ? knownDefenses(entry,types).map(g => g.name + ' ' + g.detail) : [];
  return [entry.notes,...cells,...guesses].filter(Boolean).join(' ');
}

// Le récapitulatif est construit uniquement à partir du carnet et des clés
// encore affichées : jamais depuis les effets, les noms ou le butin du MJ.
export function playerFindings({ observations, traits, butins, hasOr }, entry, types) {
  const links = [];
  const text = key => String(entry?.deductions?.[key] ?? '').trim();
  function link(section, key, glyph, label, details, certain = false) {
    links.push(`<button type="button" data-bst-action="openFinding" data-section="${section}" data-key="${_esc(key)}">
      ${icon(glyph)}<span><b>${_esc(label)}</b>${details ? `<small>${_esc(details)}</small>` : ''}</span>
      ${certain ? `<span class="bst-verified" aria-label="Confirmé" title="Confirmé">${icon('check')}</span>` : ''}
      ${icon('next')}</button>`);
  }
  const note = (section,keys,glyph,fallback,labels) => {
    const filled = keys.filter(k => carnetHasValue(entry,k,'ded'));
    if (!filled.length) return;
    const details = keys.slice(1).map((k,i) => text(k) && (labels[i] || '') + text(k)).filter(Boolean);
    link(section,filled[0],glyph,text(keys[0]) || fallback,details.join(' · '),
      filled.every(k => carnetIsCertain(entry,k,'ded')));
  };
  observations.forEach(({label,keys}) => note('s-atk',keys,'sword',label,['Toucher ','Dégâts ','Portée ']));
  traits.forEach((keys,i) => note('s-traits',keys,'spell','Capacité ' + (i + 1),[]));
  for (const {key,name,detail} of knownDefenses(entry,types)) link('s-dmg',key,'guard',name,detail);
  if (text('dmg_particularites')) link('s-dmg','dmg_particularites','guard','Particularités',text('dmg_particularites'));
  butins.forEach((keys,i) => note('s-loot',keys,'loot','Objet ' + (i + 1),['Quantité : ']));
  if (hasOr) note('s-loot',['but_nom_or','but_qte_or'],'loot','Or',['Quantité : ']);
  return links.join('');
}

export function modelResults(creatures, search, rankLabel) {
  const pool = creatures.filter(c => !search || _searchIncludes(
    [c.nom,c.type,c.environnement,rankLabel(c.rang)].filter(Boolean).join(' '),search));
  if (!pool.length) return '<p class="bst-attack-hint" role="status">Aucune créature trouvée.</p>';
  return pool.map(c => {
    const facts = [c.type || rankLabel(c.rang),c.niveau && `Niv. ${c.niveau}`,
      c.pvMax && `${c.pvMax} PV`,c.ca && `CA ${c.ca}`].filter(Boolean).join(' · ');
    return `<button type="button" class="bst-pattern" data-bst-action="useModel" data-id="${_esc(c.id)}">
      ${c.imageUrl ? `<img src="${_esc(c.imageUrl)}" loading="lazy" decoding="async" alt="">` : icon('image')}
      <span><b>${_esc(c.nom || 'Sans nom')}</b><small>${_esc(facts)}</small></span></button>`;
  }).join('');
}

export function catalogueTools(order, layout, active) {
  const view = (key, label, symbol) => `<button type="button" aria-pressed="${layout === key}" aria-label="${label}" title="${label}" data-bst-action="layout" data-mode="${key}">${icon(symbol)}</button>`;
  return `<button type="button" class="bst-control bst-mobile-filter" data-bst-action="filterDrawer" aria-controls="bst-facets" aria-expanded="false">${icon('filter')} Filtres${active ? ' · ' + active : ''}</button>
    <div class="bst-order"><select aria-label="Ordre des créatures" data-bst-action="order" data-bst-on="change">
      ${[['manual','Ordre du MJ'],['name','Nom · A à Z'],['level','Niveau croissant'],['high','Niveau décroissant']].map(([value,label]) =>
        `<option value="${value}" ${order === value ? 'selected' : ''}>${label}</option>`).join('')}
    </select></div>
    <div class="bst-views" role="group" aria-label="Affichage">${view('list','Liste','list')}${view('tiles','Galerie','tiles')}</div>`;
}

export function catalogueFacets(pool, ranks, { filterRang, filterType, filterPlace }, defaultRank, admin) {
  const facet = (label, action, field, selected, rows) =>
    `<section class="bst-facet"><h3>${label}</h3>${rows.map(([value, name, n, color]) => {
      const on = selected === value;
      return `<button type="button" aria-pressed="${on}" data-bst-action="${action}" data-${field}="${_esc(on ? '' : value)}">
        ${color ? `<i style="--rc:${color}"></i>` : ''}<span>${_esc(name)}</span><b>${n}</b></button>`;
    }).join('')}</section>`;
  const values = key => {
    const counts = new Map();
    for (const c of pool) {
      const name = String(c[key] || '').trim();
      if (name) counts.set(name, (counts.get(name) || 0) + 1);
    }
    return [...counts].sort(([a],[b]) => names.compare(a,b)).map(([k,n]) => [k,k,n]);
  };
  const types = values('type'), places = values('environnement');
  const rankRows = ranks.map(r => [r.id, r.plural || r.label, pool.filter(c => (c.rang || defaultRank) === r.id).length, r.color])
    .filter(row => row[2] || row[0] === filterRang);
  const placeRows = places.length ? `<label class="bst-facet"><span>Environnement</span>
    <select aria-label="Environnement" data-bst-action="place" data-bst-on="change">
      <option value="">Tous les milieux</option>
      ${places.map(([name,,n]) => `<option value="${_esc(name)}" ${filterPlace === name ? 'selected' : ''}>${_esc(name)} (${n})</option>`).join('')}
    </select></label>` : '';
  return `${rankRows.length ? facet('Rangs','setRang','rang',filterRang,rankRows) : ''}
    ${placeRows}${types.length ? facet('Types','setType','type',filterType,types) : ''}
    ${admin ? `<button type="button" class="bst-rank-link" data-action="openBestiaryRanksAdmin">${icon('rank')} Gérer les rangs</button>` : ''}`;
}

export function catalogueHead(admin) {
  return `<div class="bst-colhead" aria-hidden="true"><span>Créature</span><span>Rang</span><span>Niv.</span>
    ${admin ? '<span>PV</span><span>CA</span><span>Préparation</span>' : '<span>Observations</span>'}<span></span></div>`;
}
