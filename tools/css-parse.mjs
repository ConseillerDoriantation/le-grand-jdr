// Parseur CSS minimal partagé par tools/css-unused.mjs et tools/css-dupes.mjs
// (commentaires, chaînes, blocs imbriqués ; aucune dépendance).

export function skipString(css, i) {
  const quote = css[i];
  for (i++; i < css.length; i++) {
    if (css[i] === '\\') { i++; continue; }
    if (css[i] === quote) return i + 1;
  }
  return i;
}
function findBlockEnd(css, open) { // index juste après le `}` correspondant
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    const c = css[i];
    if (c === '"' || c === "'") { i = skipString(css, i) - 1; continue; }
    if (c === '/' && css[i + 1] === '*') { i = css.indexOf('*/', i + 2); if (i < 0) return css.length; i++; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return i + 1; }
  }
  return css.length;
}
// Découpe un bloc en nœuds { start, end, prelude, bodyStart } (positions absolues).
export function parseNodes(css, from, to) {
  const nodes = [];
  let i = from;
  while (i < to) {
    const c = css[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? to : e + 2; continue; }
    if (c === '}') { i++; continue; }
    // prélude jusqu'à `{` ou `;`
    let j = i;
    while (j < to && css[j] !== '{' && css[j] !== ';') {
      if (css[j] === '"' || css[j] === "'") { j = skipString(css, j); continue; }
      if (css[j] === '/' && css[j + 1] === '*') { const e = css.indexOf('*/', j + 2); j = e < 0 ? to : e + 2; continue; }
      j++;
    }
    if (j >= to || css[j] === ';') { nodes.push({ start: i, end: Math.min(j + 1, to), prelude: css.slice(i, j), statement: true }); i = j + 1; continue; }
    const end = findBlockEnd(css, j);
    nodes.push({ start: i, end, prelude: css.slice(i, j).trim(), bodyStart: j + 1, bodyEnd: end - 1 });
    i = end;
  }
  return nodes;
}

export function splitSelectors(prelude) {
  const out = []; let depth = 0; let cur = '';
  for (let i = 0; i < prelude.length; i++) {
    const c = prelude[i];
    if (c === '"' || c === "'") { const e = skipString(prelude, i); cur += prelude.slice(i, e); i = e - 1; continue; }
    if (c === '(' || c === '[') depth++;
    else if (c === ')' || c === ']') depth--;
    if (c === ',' && depth === 0) { out.push(cur); cur = ''; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}
