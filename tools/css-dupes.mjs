#!/usr/bin/env node
// ══════════════════════════════════════════════════════════════════════════════
// CSS EN DOUBLE — détection (et retrait optionnel) des règles recopiées à l'identique.
//
//   node tools/css-dupes.mjs                  → rapport par feuille (rien n'est modifié)
//   node tools/css-dupes.mjs --verbose        → + sélecteurs concernés
//   node tools/css-dupes.mjs --write a.css    → retire les copies de a.css
//   node tools/css-dupes.mjs --write --all    → idem sur toutes les feuilles
//
// Une règle est « en double » si, dans la MÊME feuille et le MÊME contexte
// (@media/@supports/@container/@layer identiques), une règle PLUS BAS a
// exactement le même sélecteur et les mêmes déclarations. On retire la copie du
// HAUT : celle du bas fixe déjà les mêmes valeurs, à la même spécificité, plus
// loin dans la cascade → aucun changement d'affichage possible.
// Hors champ (volontairement) : règles proches mais pas identiques, doublons
// entre feuilles, CSS imbriqué natif (`&`), @keyframes.
// Après --write : `node tools/bump-assets.mjs`.
// ══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseNodes, splitSelectors } from './css-parse.mjs';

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
  const named = args.filter(a => !a.startsWith('--')).map(a => path.resolve(a));
  const files = write && !args.includes('--all') ? named : (named.length ? named : listCss(CSS_DIR));
  if (write && !files.length) { console.error('Préciser une feuille ou --all.'); process.exit(1); }
  let total = 0;
  for (const file of files) {
    const css = fs.readFileSync(file, 'utf8');
    const dupes = findDuplicateRules(css);
    if (!dupes.length) continue;
    total += dupes.length;
    console.log(`${path.relative(CSS_DIR, file).padEnd(30)} ${String(dupes.length).padStart(4)} règle(s) en double`);
    if (verbose) dupes.forEach(d => console.log(`    ${d.selector.slice(0, 100)}`));
    if (write) fs.writeFileSync(file, removeDuplicateRules(css).text);
  }
  console.log(`\nTotal : ${total} règle(s)${write ? ' retirée(s)' : ' retirable(s)'}`);
}
