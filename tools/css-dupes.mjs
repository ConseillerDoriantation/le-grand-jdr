#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
// CSS EN DOUBLE — détection (et retrait optionnel) des règles recopiées à l'identique.
//
//   node tools/css-dupes.mjs                  → rapport par feuille (rien n'est modifié)
//   node tools/css-dupes.mjs --verbose        → + sélecteurs concernés
//   node tools/css-dupes.mjs --write a.css    → retire les copies de a.css
//   node tools/css-dupes.mjs --write --all    → idem sur toutes les feuilles
//   … --overridden [--verbose|--write …]      → déclarations écrasées (voir plus bas)
//
// Une règle est « en double » si, dans la MÊME feuille et le MÊME contexte
// (@media/@supports/@container/@layer identiques), une règle PLUS BAS a
// exactement le même sélecteur et les mêmes déclarations. On retire la copie du
// HAUT : celle du bas fixe déjà les mêmes valeurs, à la même spécificité, plus
// loin dans la cascade → aucun changement d'affichage possible.
// Hors champ (volontairement) : règles proches mais pas identiques, doublons
// entre feuilles, CSS imbriqué natif (`&`), @keyframes.
// --overridden : une déclaration est « écrasée » si une règle PLUS BAS, même
// sélecteur, même feuille, même contexte, redéclare la même propriété avec une
// importance au moins égale (!important en haut → seulement si !important en
// bas). Celle du bas gagne toujours, quelles que soient les règles entre les
// deux : on retire celle du haut (et la règle si elle se retrouve vide).
// Prudence : si la valeur du bas est « récente » (dvh, clamp(), color-mix(),
// clip…), celle du haut peut servir de repli à un vieux navigateur → gardée.
// Après --write : `node tools/bump-assets.mjs`.
// ══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNodes, splitSelectors, skipString } from './css-parse.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CSS_DIR = path.join(ROOT, 'assets/css');
const RECURSE = /^@(media|supports|container|layer)\b/i;
const norm = s => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\s+/g, ' ').trim();

// Copies à retirer : [{ start, end, selector }] (positions dans `css`).
export function findDuplicateRules(css) {
  const rules = [];
  (function walk(from, to, ctx) {
    for (const node of parseNodes(css, from, to)) {
      if (node.statement) continue;
      if (node.prelude.startsWith('@')) {
        if (RECURSE.test(node.prelude)) walk(node.bodyStart, node.bodyEnd, `${ctx}|${norm(node.prelude)}`);
        continue;
      }
      const body = css.slice(node.bodyStart, node.bodyEnd);
      if (body.includes('{')) continue; // imbrication native : hors champ
      const decls = norm(body).replace(/\s*;\s*/g, ';').replace(/\s*:\s*/g, ':').replace(/;$/, '');
      if (!decls) continue;
      const selector = splitSelectors(node.prelude).map(norm).join(',');
      rules.push({ start: node.start, end: node.end, selector, key: `${ctx}§${selector}§${decls}` });
    }
  })(0, css.length, '');
  const last = new Map(rules.map((r, i) => [r.key, i]));
  return rules.filter((r, i) => last.get(r.key) !== i);
}

// Valeurs qu'un navigateur ancien peut ignorer : la déclaration écrasée sert
// alors de repli, on ne la considère pas comme morte.
const RECENT_VALUE = /(\d|\b)(d|s|l)v(h|w|i|b|min|max)\b|(\d|\b)cq(w|h|i|b|min|max)\b|\b(clamp|min|max|round|mod|rem|color-mix|light-dark|oklch|oklab|lab|lch|env|fit-content|anchor)\(|-(webkit|moz|ms)-|\b(clip|pretty|balance|stable|subgrid|masonry|contents|max-content|min-content)\b/i;

// Déclarations d'un corps de règle : [{ start, end, prop, important }]
// (end inclut le `;`). null si le corps n'est pas une simple liste de déclarations.
function parseDecls(css, from, to) {
  const decls = [];
  let segStart = from, depth = 0;
  const flush = (end, withSemi) => {
    let a = segStart;
    // saute blancs et commentaires de tête
    for (;;) {
      while (a < end && /\s/.test(css[a])) a++;
      if (css.startsWith('/*', a)) { const e = css.indexOf('*/', a + 2); a = e < 0 || e > end ? end : e + 2; continue; }
      break;
    }
    const text = css.slice(a, end).replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (!text) return true;
    const colon = text.indexOf(':');
    if (colon <= 0) return false;
    const value = text.slice(colon + 1).trim();
    decls.push({
      start: a, end: withSemi ? end + 1 : end,
      prop: text.slice(0, colon).trim().toLowerCase(),
      important: /!\s*important\s*$/i.test(value),
      recent: RECENT_VALUE.test(value),
    });
    return true;
  };
  for (let i = from; i < to; i++) {
    const c = css[i];
    if (c === '"' || c === "'") { i = skipString(css, i) - 1; continue; }
    if (c === '/' && css[i + 1] === '*') { const e = css.indexOf('*/', i + 2); i = e < 0 ? to : e + 1; continue; }
    if (c === '(') depth++;
    else if (c === ')') depth--;
    else if (c === '{' || c === '}') return null;
    else if (c === ';' && depth === 0) { if (!flush(i, true)) return null; segStart = i + 1; }
  }
  return flush(to, false) ? decls : null;
}

// Déclarations écrasées : { decls: [{ start, end, prop, selector }], rules: [{ start, end, selector }] }
// (`rules` = règles dont toutes les déclarations sont écrasées : à retirer entières).
export function findOverriddenDecls(css) {
  const rules = [];
  (function walk(from, to, ctx) {
    for (const node of parseNodes(css, from, to)) {
      if (node.statement) continue;
      if (node.prelude.startsWith('@')) {
        if (RECURSE.test(node.prelude)) walk(node.bodyStart, node.bodyEnd, `${ctx}|${norm(node.prelude)}`);
        continue;
      }
      const decls = parseDecls(css, node.bodyStart, node.bodyEnd);
      if (!decls || !decls.length) continue;
      const selector = splitSelectors(node.prelude).map(norm).join(',');
      rules.push({ start: node.start, end: node.end, selector, key: `${ctx}§${selector}`, decls });
    }
  })(0, css.length, '');
  const later = new Map(); // key → Map(prop → { any, important }) des règles déjà vues (plus bas)
  const out = { decls: [], rules: [] };
  for (let r = rules.length - 1; r >= 0; r--) {
    const rule = rules[r];
    const seen = later.get(rule.key) || new Map();
    const dead = rule.decls.filter(d => {
      const s = seen.get(d.prop);
      return s && (d.important ? s.important : s.any);
    });
    if (dead.length === rule.decls.length) out.rules.push({ start: rule.start, end: rule.end, selector: rule.selector });
    else dead.forEach(d => out.decls.push({ start: d.start, end: d.end, prop: d.prop, selector: rule.selector }));
    for (const d of rule.decls) {
      if (d.recent) continue;
      const s = seen.get(d.prop) || { any: false, important: false };
      s.any = true;
      if (d.important) s.important = true;
      seen.set(d.prop, s);
    }
    later.set(rule.key, seen);
  }
  return out;
}

// Coupe [start, end) ; si la ligne ne contient plus que des blancs, retire la ligne.
function cutSpan(out, start, end) {
  let s = start, e = end;
  while (e < out.length && (out[e] === ' ' || out[e] === '\t')) e++;
  const lineStart = out.lastIndexOf('\n', s - 1) + 1;
  if (/^[ \t]*$/.test(out.slice(lineStart, s)) && (out[e] === '\n' || out.startsWith('\r\n', e))) {
    s = lineStart;
    e += out[e] === '\n' ? 1 : 2;
  }
  return out.slice(0, s) + out.slice(e);
}

export function removeOverriddenDecls(css) {
  const { decls, rules } = findOverriddenDecls(css);
  let out = css;
  for (const { start, end } of [...decls, ...rules].sort((a, b) => b.start - a.start)) out = cutSpan(out, start, end);
  return { text: out, removed: decls.length + rules.length };
}

export function removeDuplicateRules(css) {
  let out = css;
  const dupes = findDuplicateRules(css);
  for (const { start, end } of [...dupes].sort((a, b) => b.start - a.start)) {
    let s = start, e = end;
    while (s > 0 && (out[s - 1] === ' ' || out[s - 1] === '\t')) s--;
    if (out.startsWith('\r\n', e)) e += 2; else if (out[e] === '\n') e++;
    out = out.slice(0, s) + out.slice(e);
  }
  return { text: out, removed: dupes.length };
}

const listCss = (dir, out = []) => {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listCss(full, out);
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
};

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = process.argv.slice(2);
  const write = args.includes('--write');
  const verbose = args.includes('--verbose');
  const overridden = args.includes('--overridden');
  const named = args.filter(a => !a.startsWith('--')).map(a => path.resolve(a));
  const files = write && !args.includes('--all') ? named : (named.length ? named : listCss(CSS_DIR));
  if (write && !files.length) { console.error('Préciser une feuille ou --all.'); process.exit(1); }
  let total = 0;
  for (const file of files) {
    const css = fs.readFileSync(file, 'utf8');
    if (overridden) {
      const found = findOverriddenDecls(css);
      const n = found.decls.length + found.rules.length;
      if (!n) continue;
      total += n;
      console.log(`${path.relative(CSS_DIR, file).padEnd(30)} ${String(found.decls.length).padStart(4)} déclaration(s) écrasée(s), ${found.rules.length} règle(s) entièrement écrasée(s)`);
      if (verbose) {
        found.rules.forEach(r => console.log(`    [règle] ${r.selector.slice(0, 100)}`));
        found.decls.forEach(d => console.log(`    ${d.prop.padEnd(22)} ${d.selector.slice(0, 80)}`));
      }
      if (write) fs.writeFileSync(file, removeOverriddenDecls(css).text);
      continue;
    }
    const dupes = findDuplicateRules(css);
    if (!dupes.length) continue;
    total += dupes.length;
    console.log(`${path.relative(CSS_DIR, file).padEnd(30)} ${String(dupes.length).padStart(4)} règle(s) en double`);
    if (verbose) dupes.forEach(d => console.log(`    ${d.selector.slice(0, 100)}`));
    if (write) fs.writeFileSync(file, removeDuplicateRules(css).text);
  }
  const unit = overridden ? 'déclaration(s)/règle(s)' : 'règle(s)';
  console.log(`\nTotal : ${total} ${unit}${write ? ' retirée(s)' : ' retirable(s)'}`);
}
