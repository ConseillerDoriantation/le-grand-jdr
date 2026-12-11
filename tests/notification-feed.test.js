import test from 'node:test';
import assert from 'node:assert/strict';
import {
  OTHER_CATEGORY,
  categoryOf,
  countByCategory,
  filterByCategory,
  groupNotificationsByDay,
  isUnread,
  notificationDayLabel,
  notificationTimeLabel,
  receivedAt,
  sortByRecent,
} from '../assets/js/shared/notification-feed.js';

// Dates construites en heure LOCALE : le test passe quel que soit le fuseau.
const NOW = new Date(2026, 11, 11, 15, 0).getTime(); // vendredi 11 décembre 2026, 15:00
const at = (d, h, m = 0, y = 2026, mo = 11) => new Date(y, mo, d, h, m).getTime();

test('libellé d’heure : à l’instant, il y a N min, puis HH:MM', () => {
  assert.equal(notificationTimeLabel(NOW - 20_000, NOW), 'à l’instant');
  assert.equal(notificationTimeLabel(NOW + 30_000, NOW), 'à l’instant', 'horloge en avance : pas de durée négative');
  assert.equal(notificationTimeLabel(NOW - 12 * 60_000, NOW), 'il y a 12 min');
  assert.equal(notificationTimeLabel(at(11, 13, 5), NOW), '13:05');
  assert.equal(notificationTimeLabel(at(9, 9, 30), NOW), '09:30');
});

test('libellé d’heure : moins d’une heure mais la veille → heure, pas « il y a »', () => {
  const justAfterMidnight = at(12, 0, 10);
  assert.equal(notificationTimeLabel(at(11, 23, 50), justAfterMidnight), '23:50');
});

test('libellé de jour : Aujourd’hui, Hier, puis jour et date (année si différente)', () => {
  assert.equal(notificationDayLabel(at(11, 8), NOW), 'Aujourd’hui');
  assert.equal(notificationDayLabel(at(10, 22), NOW), 'Hier');
  assert.equal(notificationDayLabel(at(8, 10), NOW), 'Mardi 8 décembre');
  assert.equal(notificationDayLabel(at(30, 10, 0, 2025, 11), NOW), 'Mardi 30 décembre 2025');
  // Changement de mois : la veille du 1er janvier.
  assert.equal(notificationDayLabel(at(31, 20, 0, 2026, 11), at(1, 9, 0, 2027, 0)), 'Hier');
});

test('regroupement par jour : trié par moment de l’événement, groupes ordonnés', () => {
  const items = [
    { id: 'late', at: at(10, 9) },        // reçu en dernier mais daté d'hier
    { id: 'a', at: at(11, 14) },
    { id: 'b', at: at(11, 9) },
    { id: 'c', at: at(8, 18) },
  ];
  const groups = groupNotificationsByDay(items, NOW);
  assert.deepEqual(groups.map(g => g.label), ['Aujourd’hui', 'Hier', 'Mardi 8 décembre']);
  assert.deepEqual(groups.map(g => g.items.map(i => i.id)), [['a', 'b'], ['late'], ['c']]);
  assert.deepEqual(items.map(i => i.id), ['late', 'a', 'b', 'c'], 'l’entrée n’est pas mutée');
});

test('non lu : basé sur la réception, pas sur la date de l’événement', () => {
  const readAt = at(11, 12);
  assert.equal(isUnread({ at: at(10, 9), rcv: at(11, 14) }, readAt), true, 'vieil événement reçu après le passage');
  assert.equal(isUnread({ at: at(11, 14), rcv: at(11, 11) }, readAt), false);
  assert.equal(isUnread({ at: at(11, 13) }, readAt), true, 'sans rcv : repli sur at');
  assert.equal(receivedAt({ at: 5 }), 5);
  assert.equal(isUnread({ at: 1 }, undefined), true);
});

test('comptes par catégorie dans l’ordre du registre, « autre » en dernier', () => {
  const items = [{ cat: 'loot' }, { cat: 'bastion' }, {}, { cat: 'loot' }, { cat: 'inconnue' }];
  const order = ['bastion', 'session', 'loot'];
  assert.deepEqual(countByCategory(items, order), [
    { cat: 'bastion', count: 1 },
    { cat: 'loot', count: 2 },
    { cat: OTHER_CATEGORY, count: 1 },
    { cat: 'inconnue', count: 1 },
  ]);
  assert.equal(categoryOf({}), OTHER_CATEGORY);
});

test('filtre par catégorie : « all » ou vide = tout, sinon la catégorie (autre comprise)', () => {
  const items = [{ id: 1, cat: 'loot' }, { id: 2 }, { id: 3, cat: 'bastion' }];
  assert.equal(filterByCategory(items, 'all').length, 3);
  assert.equal(filterByCategory(items, '').length, 3);
  assert.deepEqual(filterByCategory(items, 'loot').map(i => i.id), [1]);
  assert.deepEqual(filterByCategory(items, OTHER_CATEGORY).map(i => i.id), [2]);
  assert.deepEqual(sortByRecent([{ at: 1 }, { at: 3 }, { at: 2 }]).map(i => i.at), [3, 2, 1]);
});
