import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const vtt = readFileSync(new URL('../assets/js/features/vtt/vtt.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/vtt-table.css', import.meta.url), 'utf8');

test('le bouton Réinitialiser ne déplace pas les steppers pendant les ajustements', () => {
  // Le bouton garde sa place même inactif. disabled le retire aussi du clavier.
  assert.match(vtt, /class="vtt-atk-reset"[^>]* disabled /);
  assert.doesNotMatch(vtt, /class="vtt-atk-reset"[^>]*\shidden/);
  assert.match(vtt, /reset\.disabled = !inputs\.some\(el => adjustment\(el\)\)/);
  assert.match(css, /\.vtt-atk-reset:disabled\s*\{[^}]*visibility:\s*hidden[^}]*pointer-events:\s*none/s);
  assert.match(css, /\.vtt-atk-reset\s*\{[^}]*visibility:\s*visible[^}]*pointer-events:\s*auto/s);
});
