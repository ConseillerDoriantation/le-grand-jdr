import { _norm } from '../shared/html.js';

// Symboles communs au catalogue, à l'atelier et à la forge.
const _SHOP_ICONS = {
  bag: '<path d="M5 8h14l-1 13H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  wand: '<path d="M4 20 15 9M14 4v2M18 6l-1.4 1.4M20 10h-2M12 8l4 4"/>',
  hammer: '<path d="m14 6 4 4M4 20l9-9M12.5 4.5l2-2 7 7-2 2z"/>',
  receipt: '<path d="M6 3h12v18l-3-2-3 2-3-2-3 2z"/><path d="M9 8h6M9 12h6"/>',
  cart: '<path d="M3 4h2.5l2.2 11h10.6L20.5 7H7"/><circle cx="9.5" cy="19.5" r="1.3"/><circle cx="17" cy="19.5" r="1.3"/>',
  x: '<path d="M6 6l12 12M18 6 6 18"/>',
  chevron: '<path d="m9 6 6 6-6 6"/>',
  chevronLeft: '<path d="m15 6-6 6 6 6"/>',
  up: '<path d="M12 19V5M6 11l6-6 6 6"/>',
  coin: '<circle cx="12" cy="12" r="8"/><path d="M14.8 9.4c-.6-.7-1.5-1-2.7-1-1.5 0-2.5.7-2.5 1.8 0 2.8 5.2 1.3 5.2 4 0 1.1-1 1.9-2.7 1.9-1.3 0-2.3-.4-3-1.2M12 6.8v10.4"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h10.5a5.5 5.5 0 0 1 0 11H11"/>',
  save: '<path d="M5 4h11l3 3v13H5z"/><path d="M8 4v5h7V4M8 20v-6h8v6"/>',
  trash: '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="M20 20l-3.5-3.5"/>',
  shield: '<path d="M12 3l7 3v5.5c0 4.3-3 7.7-7 9.5-4-1.8-7-5.2-7-9.5V6z"/>',
  heart: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z"/>',
  mana: '<path d="M12 3l6 9-6 9-6-9z"/>',
  move: '<path d="M13 4a1.6 1.6 0 1 1 0 .01M9 20l2.5-6 3 2.5V21M8 11l3-3 3.5 2 2.5 3.5M11.5 8 9.5 13"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/>',
  warn: '<path d="M12 4l9 16H3z"/><path d="M12 10v4M12 17v.5"/>',
  eye: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  eyeOff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a9.7 9.7 0 0 0 5.4-1.6M9.9 9.9a3 3 0 0 0 4.2 4.2"/>',
  image: '<rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="m21 16-5-5-9 8"/>',
  swap: '<path d="M4 8h13l-3-3M20 16H7l3 3"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v6M12 7.5v.01"/>',
  select: '<rect x="3" y="3" width="18" height="18" rx="3"/><path d="m7 12 3 3 7-7"/>',
  edit: '<path d="m16 4 4 4-12 12-5 1 1-5L16 4Zm0 0 2-2 4 4-2 2"/>',
  sword: '<path d="m3 21 5-5m-4-4 8 8m-6-6L17 3l4-1-1 5L10 17"/>',
  bow: '<path d="M3 3c3 7 11 15 18 18C21 9 15 3 3 3ZM4 20 20 4m-5 0h5v5"/>',
  axe: '<path d="M4 20 18 4m-7 0 9 8 2-4-7-6zM9 6l9 8-2 5Q6 17 4 8z"/>',
  ring: '<circle cx="12" cy="14" r="7"/><path d="m10 7-3-3 2-2h6l2 2-3 3m-6 7q.5-3 3-4"/>',
  pendant: '<path d="M5 3q7 13 14 0m-7 6-5 6 5 7 5-7zM10 15l2-2"/>',
  boots: '<path d="M4 3h10v8l6 4v5H4zm0 4h10M4 17h16m-9-6h3m-1 3 2-2"/>',
  crown: '<path d="M5 17 3 6l5 4 4-6 4 6 5-4-2 11zM5 21h14"/>',
  book: '<path d="M4 19V5q0-2 2-2h13v14H6a2 2 0 0 0 0 4h13m-2-4v4M8 3v14m3-10h5"/>',
  flask: '<path d="M8 3h8m-6 0v6l-6 9c-1 2 0 3 2 3h12c2 0 3-1 2-3l-6-9V3M7 14c3-2 6 2 10 0"/>',
  leaf: '<path d="M4 21q3-6 10-10M6 17C0 5 16 7 20 3q1 19-14 14"/>',
  cube: '<path d="m12 2 9 5v10l-9 5-9-5V7zM3 7l9 5 9-5m-9 5v10m-5-17 9 5"/>',
  gem: '<path d="m3 9 4-5h10l4 5-9 12zm0 0h18m-9-5L8 9l4 12 4-12z"/>',
  food: '<path d="M12 8C1 2 1 17 8 21c3-1 5-1 8 0 7-4 7-19-4-13zm0-1q0-5 5-5m-5 5L9 3"/>',
  key: '<circle cx="16" cy="8" r="5"/><path d="M12 12 3 21m2-2 3 3m0-6 2 2"/>',
  star: '<path d="m12 3 3 6 6 1-4.5 4.5 1 6.5-5.5-3-5.5 3 1-6.5L3 10l6-1z"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 4V3H4v13h1"/>',
  check: '<path d="m4 12 5 5L20 6"/>',
  sliders: '<path d="M3 7h3m4 0h11M3 17h11m4 0h3"/><circle cx="8" cy="7" r="2"/><circle cx="16" cy="17" r="2"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  minus: '<path d="M5 12h14"/>',
  grid: '<path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/>',
  rows: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1"/>',
  history: '<path d="M3 11a9 9 0 1 1 2 7M3 5v6h6m3-4v5l3 2"/>',
  more: '<path d="M5 12h.2m6.8 0h.2m6.8 0h.2" stroke-width="3"/>',
  arrow: '<path d="M3 12h17m-7-7 7 7-7 7"/>',
  sort: '<path d="M7 20V4m-4 4 4-4 4 4m6-4v16m-4-4 4 4 4-4"/>',
  store: '<path d="m3 9 2-6h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0zm2 3v9h14v-9M9 9l1-6m5 6-1-6m-4 18v-5h4v5"/>',
  armor: '<path d="M8 3 3 5l2 6 2 1-1 8 6 2 6-2-1-8 2-1 2-6-5-2a4 4 0 0 1-8 0Z M7 12l5 2 5-2M12 14v7M6 17l6 1 6-1"/>',
  scroll: '<path d="M6 3a3 3 0 0 0-3 3v2h4M6 3h11a2 2 0 0 1 2 2v10M6 3a2 2 0 0 1 2 2v14a2 2 0 0 0 4 0v-3h10v2a3 3 0 0 1-3 3h-9M11 8h5m-5 4h3"/>',
  dagger: '<path d="M3 21l6-6m-4-4 8 8m-6-6 7-7 7-3-3 7-7 7"/>',
  rapier: '<path d="M3 21l6-6m-5-4 9 9M9 15 21 3M5 12q-5 7 3 8l3-2"/>',
  orb: '<circle cx="12" cy="10" r="8"/><path d="M8 9a4 4 0 0 1 4-3m-4 11-2 4h12l-2-4"/>',
  cloak: '<path d="M12 2C5 4 5 8 6 10L3 21h7l2-7 2 7h7l-3-11c1-3 0-6-6-8Zm-6 8 6 2 6-2m-9-2 3-2 3 2"/>',
  leather: '<path d="m8 3-6 4 3 5 3-2-2 11h12l-2-11 3 2 3-5-6-4-4 5-4-5Zm-1 12h10M12 8v4"/>',
  glove: '<path d="M8 21h9v-3l3-7V6a1.5 1.5 0 0 0-3 0v5-7a1.5 1.5 0 0 0-3 0v6-7a1.5 1.5 0 0 0-3 0v7-5a1.5 1.5 0 0 0-3 0v8l-3-3c-1-1-3 1-2 2l5 6Zm0-3h9"/>',
  belt: '<rect x="2" y="8" width="20" height="8" rx="1"/><rect x="7" y="6" width="7" height="12" rx="1"/><path d="M11 12h3m3 0h.1m2.8 0h.1"/>',
  potion: '<path d="M8 2h8m-6 0v6a7 7 0 1 0 4 0V2M6 13q3-2 6 0t6 0"/>',
  bread: '<path d="M20 4Q16 0 8 8t-4 12q4 4 12-4t4-12ZM6 10l3 3m1-7 3 3m1-6 3 3M3 14l3 3"/>',
  hide: '<path d="M3 5 7 2q5 5 10 0l4 3q-6 7 0 14l-4 3q-5-5-10 0l-4-3q6-7 0-14Z"/>',
  chest: '<rect x="2" y="5" width="20" height="15" rx="3"/><rect x="10" y="10" width="4" height="5" rx="1"/><path d="M2 12h8m4 0h8M6 5v15M18 5v15"/>',
  tool: '<path d="M21 5a6 6 0 0 1-7 8l-8 8a2 2 0 1 1-3-3l8-8a6 6 0 0 1 8-7l-4 4 2 2Z"/>',
  compass: '<circle cx="12" cy="12" r="9"/><path d="m16 8-2.5 5.5L8 16l2.5-5.5z"/>',
};
export function _shopIcon(name, cls = 'shc-svg') {
  return `<svg class="${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${_SHOP_ICONS[name] || ''}</svg>`;
}

export function itemSymbolName(item = {}, template = item.template, category = {}) {
  const name = _norm([item.nom, item.format, item.typeArme, item.formatArme, item.slotArmure, item.slotBijou, item.type, category?.nom].filter(Boolean).join(' '));
  if (template === 'arme' || /\barmes?\b/.test(name)) {
    if (/bouclier/.test(name)) return 'shield';
    if (/focal|baton|baguette|sceptre|grimoire/.test(name)) return 'wand';
    if (/\b(arc|arbalete|fronde)\b|distance/.test(name)) return 'bow';
    if (/hache/.test(name)) return 'axe';
    if (/marteau|masse/.test(name)) return 'hammer';
    return 'sword';
  }
  if (/tete|heaume|casque|couronne/.test(name)) return 'crown';
  if (/pieds|bottes?|chaussure/.test(name)) return 'boots';
  if (template === 'armure' || /armure|protection|bouclier/.test(name)) return 'shield';
  if (/anneau|bague/.test(name)) return 'ring';
  if (template === 'bijou' || /bijou|pendentif|amulette|collier/.test(name)) return 'pendant';
  if (/potions?|elixir|fiole|huile|onguents?|breuvage/.test(name)) return 'flask';
  if (/livres?|lettre|ecrit|manuscrit|parchemin|grimoire|recueil/.test(name) || item.hasReadableContent || item.readableContent || item.readable?.enabled) return 'book';
  if (/feuille|herbe|plante|racine|herborist/.test(name)) return 'leaf';
  if (/materia|composant|minerai|ressource/.test(name)) return 'cube';
  if (/gemme|cristal|tresor|pierre/.test(name)) return 'gem';
  if (/ration|provision|nourriture|aliment|vivres/.test(name)) return 'food';
  if (/\bclef?s?\b|quete/.test(name)) return 'key';
  return template === 'consommable' ? 'flask' : 'bag';
}

export function shopSymbol(item, template, category) {
  return _shopIcon(itemSymbolName(item, template, category), 'shc-symbol');
}

// Pictogrammes par défaut ; les illustrations choisies par le MJ restent prioritaires.
export function shopMotif(item = {}, template = item.template, category = {}) {
  const name = _norm([item.nom, item.format, item.typeArme, item.slotBijou].filter(Boolean).join(' '));
  if (/bouclier|pavois/.test(name)) return 'shield';
  if (/dague|couteau|poignard/.test(name)) return 'dagger';
  if (/rapiere|fleuret|sabre/.test(name)) return 'rapier';
  if (/\b(orbes?|focaliseur|spheres?)\b/.test(name)) return 'orb';
  if (/gants?|gantelet|brassard/.test(name)) return 'glove';
  if (/cape|manteau|capuche/.test(name)) return 'cloak';
  if (/ceinture|ceinturon/.test(name)) return 'belt';
  if (/tunique|robe|pourpoint|veste/.test(name)) return 'leather';
  if (/lettre|parchemin|pergamin|missive/.test(name)) return 'scroll';
  if (/\b(pains?|brioches?)\b/.test(name)) return 'bread';
  if (/\b(cuirs?|peaux?|etoffes?)\b/.test(name)) return template === 'armure' ? 'leather' : 'hide';
  if (/coffre|cassette|tresor/.test(name)) return 'chest';
  const base = itemSymbolName(item, template, category);
  if (base === 'shield' && !/bouclier/.test(_norm(category?.nom))) return 'armor';
  if (base === 'flask') {
    if (/mana|magie|\bpm\b/.test(name)) return 'mana';
    if (/poison|antidote|venin|elixir/.test(name)) return 'potion';
  }
  return base;
}

export function shopPicture(item, template, category) {
  return _shopIcon(shopMotif(item, template, category), 'shc-symbol');
}
