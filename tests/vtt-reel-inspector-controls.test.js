import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../assets/css/vtt.css', import.meta.url), 'utf8');
const table = readFileSync(new URL('../assets/css/vtt-table.css', import.meta.url), 'utf8');
const inspector = readFileSync(new URL('../assets/js/features/vtt/vtt-inspector.js', import.meta.url), 'utf8');

test('les icônes du bandeau des scènes restent contenues dans leurs boutons', () => {
  assert.match(table, /:is\(\.vtt-reel-actions,\.vtt-scene-popover-actions\) button\s*\{[^}]*width:27px;[^}]*height:27px;[^}]*place-items:center;[^}]*overflow:hidden/s);
  assert.match(table, /:is\(\.vtt-reel-actions,\.vtt-scene-popover-actions\) svg\s*\{[^}]*width:15px;[^}]*height:15px/s);
  assert.match(table, /#vtt-scene-reel \.vtt-reel-new svg\s*\{[^}]*width:20px;[^}]*height:20px/s);
});

test('Réinitialiser utilise un bouton compact structuré dans les stats du pupitre', () => {
  assert.match(inspector, /class="vtt-stat-reset"[^>]*>\$\{_insIcon\('reset'\)\}Réinitialiser/);
  assert.match(css, /\.vtt-stat-reset\s*\{[^}]*height:\s*27px;[^}]*border:\s*1px solid var\(--border\)/s);
  assert.match(css, /\.vtt-stat-reset:hover/);
});
