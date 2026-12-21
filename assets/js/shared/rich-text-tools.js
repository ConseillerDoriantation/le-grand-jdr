// Outils indépendants du DOM de l’éditeur. Les positions Quill sont en unités
// UTF-16 ; une mention, une image ou un dé comptent chacun pour une position.
import { _norm, normalizeImageUrl } from './html.js';
import { CLOUDINARY_ENABLED, isCloudinaryUrl } from './media-hosting.js';
import { parseDiceExpression } from './dice-expression.js';

export function documentText(ops) {
  return ops.map(op => typeof op.insert === 'string' ? op.insert : '\uFFFC').join('');
}

export function textMatches(ops, needle, exact = false) {
  if (!needle || /[\uFFFC\n\r]/.test(needle)) return [];
  const text = documentText(ops);
  const literal = needle.replace(/[.*+?^\x24{}()|[\]\\]/g, '\\$&');
  return Array.from(text.matchAll(new RegExp(literal, exact ? 'gu' : 'giu')), m => m.index);
}

// Éviter qu’un lien, une adresse mail ou une formule incomplète ouvrent
// un menu. Ne retirer que la séquence réellement tapée dans ce paragraphe.
export function editorTrigger(prefix) {
  const slash = /^\/([\p{L}\d-]{0,32})$/u.exec(prefix);
  if (slash) return { type:'slash', query:slash[1], length:prefix.length };
  const mention = /(?:^|[\s([«“])@([\p{L}\p{M}\d_’'.-]{0,40})$/u.exec(prefix);
  if (mention) return { type:'mention', query:mention[1], length:mention[1].length + 1 };
  const dice = /\[([0-9d +\-]{2,62})\]$/i.exec(prefix);
  if (dice && diceFormula(dice[1])) return { type:'dice', query:dice[1], length:dice[0].length };
  return null;
}

export function diceFormula(raw) {
  const parsed = parseDiceExpression(raw);
  return parsed?.terms.some(t=>t.type==='dice') ? parsed.expr : '';
}

export function editorUrl(value, image = false) {
  let raw = String(value || '').trim();
  if (!raw || /[\\\u0000-\u001f]/.test(raw) || raw.startsWith('//')) return '';
  if (!image && /^(?:mailto:|tel:|#)\S+$/i.test(raw)) return raw;
  if (!image && /^[^\s@/:]+@[^\s@/:]+\.[a-z]{2,}$/i.test(raw)) return 'mailto:'+raw;
  if (/^(?:\/|\.\/|\.\.\/|images\/|assets\/)/.test(raw)) return image ? normalizeImageUrl(raw) : raw;
  if (!/^https?:\/\//i.test(raw)) {
    if (!/^[^\s:/?#]+\.[^\s:/?#]+(?:[/?#]|$)/.test(raw)) return '';
    raw = 'https://' + raw;
  }
  try {
    const url = new URL(raw);
    if (!url.hostname || url.username || url.password) return '';
    if (image && !CLOUDINARY_ENABLED && isCloudinaryUrl(raw)) return '';
    return image ? normalizeImageUrl(raw) : raw.replaceAll(' ', '%20');
  } catch { return ''; /* adresse incomplète */ }
}

export function mentionMatches(entities, query, kind, types) {
  const needle = _norm(query);
  const seen = new Set();
  const results = [];
  for (const entity of entities) {
    if (!entity.label || (kind && entity.kind !== kind)) continue;
    const label = _norm(entity.label);
    const key = entity.kind + ':' + (entity.kind === 'joueur' ? label : entity.ref || label);
    if (!label || seen.has(key)) continue;
    seen.add(key);
    const score = label === needle ? 0 : label.startsWith(needle) ? 1 : label.includes(needle) ? 2 : 3;
    if (score === 3 && !_norm(entity.detail + ' ' + types[entity.kind]?.label).includes(needle)) continue;
    results.push({ entity, score });
  }
  const order = Object.keys(types);
  return results.sort((a,b) => a.score - b.score
    || order.indexOf(a.entity.kind) - order.indexOf(b.entity.kind)
    || a.entity.label.localeCompare(b.entity.label, 'fr')).slice(0, 40).map(x => x.entity);
}
