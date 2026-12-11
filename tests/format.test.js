import test from 'node:test';
import assert from 'node:assert/strict';
import { formatGold, goldLabel, formatClock, localDayKey, pad2, textColor } from '../assets/js/shared/format.js';

const nbsp = s => s.replace(/[  ]/g, ' ');

test('formatGold : séparateur fr, au plus 2 décimales, jamais NaN', () => {
  assert.equal(nbsp(formatGold(1234)), '1 234');
  assert.equal(formatGold(12.5), '12,5');
  assert.equal(formatGold(12.345), '12,35');
  assert.equal(formatGold('7'), '7');
  assert.equal(formatGold(null), '0');
  assert.equal(formatGold('abc'), '0');
  assert.equal(nbsp(goldLabel(1500)), '1 500 or');
});

test('formatClock : HH:MM depuis une Date, des millisecondes ou une chaîne', () => {
  const d = new Date(2026, 11, 9, 21, 7);
  assert.equal(formatClock(d), '21:07');
  assert.equal(formatClock(d.getTime()), '21:07');
  assert.equal(formatClock(d.toISOString()), '21:07');
});

test('localDayKey : jour local, pas UTC', () => {
  assert.equal(localDayKey(new Date(2026, 0, 5, 0, 30)), '2026-01-05');
  assert.equal(localDayKey(new Date(2026, 11, 31, 23, 59)), '2026-12-31');
  assert.match(localDayKey(), /^\d{4}-\d{2}-\d{2}$/);
});

test('pad2 : deux chiffres, nombres plus longs intacts', () => {
  assert.equal(pad2(7), '07');
  assert.equal(pad2(0), '00');
  assert.equal(pad2(12), '12');
  assert.equal(pad2(123), '123');
});

test('textColor : même teinte, luminosité plafonnée par --tx-cap', () => {
  assert.equal(textColor('#f4c430'), 'oklch(from #f4c430 min(l, var(--tx-cap)) c h)');
  assert.equal(textColor('var(--rc)'), 'oklch(from var(--rc) min(l, var(--tx-cap)) c h)');
  assert.equal(textColor(''), '');
  assert.equal(textColor(undefined), '');
});
