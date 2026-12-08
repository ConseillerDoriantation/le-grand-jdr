import test from 'node:test';
import assert from 'node:assert/strict';
import { findDuplicateRules, removeDuplicateRules } from '../tools/css-dupes.mjs';

test('retire la copie du haut d’une règle identique, garde celle du bas', () => {
  const css = '.a { color: red; }\n.b { margin: 0 }\n.a{color:red}\n';
  assert.equal(findDuplicateRules(css).length, 1);
  assert.equal(removeDuplicateRules(css).text, '.b { margin: 0 }\n.a{color:red}\n');
});

test('ne touche pas aux règles qui diffèrent par le contexte, les valeurs ou le sélecteur', () => {
  const css = [
    '.a { color: red }',
    '@media (max-width: 600px) { .a { color: red } }',
    '.a { color: blue }',
    '.a, .b { color: red }',
    '.a:hover { color: red }',
  ].join('\n');
  assert.equal(findDuplicateRules(css).length, 0);
});

test('même @media : doublon retiré ; CSS imbriqué et commentaires ignorés', () => {
  const css = '@media print { .x { top: 0 } }\n@media print { .x { /* note */ top: 0; } }\n.n { & .m { top: 0 } }\n.n { & .m { top: 0 } }\n';
  const dupes = findDuplicateRules(css);
  assert.equal(dupes.length, 1);
  assert.equal(dupes[0].selector, '.x');
});

test('--overridden : retire la déclaration du haut redéclarée plus bas, même entre deux autres règles', async () => {
  const { findOverriddenDecls, removeOverriddenDecls } = await import('../tools/css-dupes.mjs');
  const css = '.a {\n  color: red;\n  margin: 0;\n}\n.b { color: blue }\n.a { color: green }\n';
  assert.equal(findOverriddenDecls(css).decls.length, 1);
  assert.equal(removeOverriddenDecls(css).text, '.a {\n  margin: 0;\n}\n.b { color: blue }\n.a { color: green }\n');
});

test('--overridden : règle entièrement écrasée retirée ; !important, contexte et valeurs récentes respectés', async () => {
  const { findOverriddenDecls, removeOverriddenDecls } = await import('../tools/css-dupes.mjs');
  assert.equal(removeOverriddenDecls('.a { top: 0 }\n.a { top: 1px; left: 0 }\n').text, '.a { top: 1px; left: 0 }\n');
  const kept = [
    '.a { color: red !important }\n.a { color: blue }',             // l'important du haut gagne
    '.a { color: red }\n@media print { .a { color: blue } }',          // autre contexte
    '.a { height: 100vh }\n.a { height: 100dvh }',                     // repli pour vieux navigateurs
    '.a { color: red }\n.a, .b { color: blue }',                       // autre sélecteur
    '.a { background: url("x;y.png") }\n.n { & .a { top: 0 } }',      // ; dans une chaîne, imbrication
  ];
  for (const css of kept) {
    const f = findOverriddenDecls(css);
    assert.equal(f.decls.length + f.rules.length, 0, css);
  }
  assert.equal(findOverriddenDecls('.a { color: red }\n.a { color: blue !important }').rules.length, 1);
});
