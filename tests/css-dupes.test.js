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
