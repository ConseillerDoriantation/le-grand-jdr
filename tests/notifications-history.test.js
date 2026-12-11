import test, { beforeEach } from 'node:test';
import assert from 'node:assert/strict';

// Environnement navigateur minimal : localStorage en mémoire + document sans DOM
// (showNotif s'arrête faute de #notif, ce qui suffit à tester l'historique).
const store = new Map();
globalThis.localStorage = {
  getItem: k => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: k => { store.delete(k); },
};
globalThis.document = Object.assign(new EventTarget(), { hidden: false, getElementById: () => null });

const { STATE } = await import('../assets/js/core/state.js');
const {
  clearNotificationHistory,
  eventToastText,
  getNotificationHistory,
  getUnreadNotificationCount,
  markNotificationsRead,
  notifyEvent,
  recordNotification,
} = await import('../assets/js/shared/notifications.js');
const {
  hasCustomNotifPrefs,
  isNotifPaused,
  resetNotifPrefs,
  setNotifPaused,
  setNotifPref,
} = await import('../assets/js/shared/notification-prefs.js');

beforeEach(() => {
  store.clear();
  STATE.user = { uid: 'u1' };
  STATE.adventure = { id: 'a1' };
});

test('une entrée garde sa catégorie, sa cible et ses deux instants', () => {
  recordNotification('Brakka a acheté votre offre', 'info', { id: 'wall:1', at: 1000, page: 'bastion', sub: 'post:p1', cat: 'bastion' });
  const [item] = getNotificationHistory();
  assert.equal(item.cat, 'bastion');
  assert.equal(item.page, 'bastion');
  assert.equal(item.sub, 'post:p1');
  assert.equal(item.at, 1000, 'moment de l’événement');
  assert.ok(item.rcv >= Date.now() - 1000, 'moment de réception');
  recordNotification('Brakka a acheté votre offre', 'info', { id: 'wall:1', cat: 'bastion' });
  assert.equal(getNotificationHistory().length, 1, 'dédoublonné par id');
});

test('l’historique est borné à 50 entrées', () => {
  for (let i = 0; i < 60; i++) recordNotification(`Événement ${i}`, 'info', { id: `e${i}`, cat: 'quest' });
  const history = getNotificationHistory();
  assert.equal(history.length, 50);
  assert.equal(history[0].message, 'Événement 59');
});

test('non lu : un vieil événement livré après le passage reste une nouveauté', async () => {
  recordNotification('Quête terminée', 'success', { id: 'q1', cat: 'quest' });
  assert.equal(getUnreadNotificationCount(), 1);
  markNotificationsRead();
  assert.equal(getUnreadNotificationCount(), 0);
  await new Promise(resolve => setTimeout(resolve, 5));
  // Livré en retard : daté d'il y a une heure, reçu maintenant.
  recordNotification('Message du mur', 'info', { id: 'wall:old', at: Date.now() - 3_600_000, cat: 'bastion' });
  assert.equal(getUnreadNotificationCount(), 1);
  markNotificationsRead();
  assert.equal(getUnreadNotificationCount(), 0, 'le marqueur couvre toutes les réceptions, pas la 1re entrée');
});

test('tout effacer renvoie une annulation qui garde ce qui est arrivé entre-temps', () => {
  recordNotification('A', 'info', { id: 'a', cat: 'loot' });
  recordNotification('B', 'info', { id: 'b', cat: 'loot' });
  const undo = clearNotificationHistory();
  assert.equal(getNotificationHistory().length, 0);
  recordNotification('C', 'info', { id: 'c', cat: 'quest' });
  undo();
  assert.deepEqual(getNotificationHistory().map(i => i.id), ['c', 'b', 'a']);
});

test('la migration v1 conserve les vrais événements et leur état lu sans effacer l’original', () => {
  const key = 'jdr-notifications:u1:a1';
  const legacy = [
    { id: 'q1', message: '🧭 Quête terminée : la crypte.', type: 'success', at: 3 },
    { id: 'wall:1', message: 'Mira vous mentionne', page: 'bastion', sub: 'post:p1', at: 2 },
    { id: 'x', message: 'Personnage sauvegardé.', at: 1 },
  ];
  store.set(key, JSON.stringify(legacy));
  store.set(`${key}:read`, '2');
  assert.equal(getUnreadNotificationCount(), 1);
  assert.deepEqual(getNotificationHistory().map(i => [i.cat, i.message]), [
    ['quest', 'Quête terminée : la crypte.'],
    ['bastion', 'Mira vous mentionne'],
  ]);
  assert.equal(getNotificationHistory()[1].sub, 'post:p1');
  clearNotificationHistory();
  assert.equal(getNotificationHistory().length, 0, 'pas de réimport après effacement');
  assert.deepEqual(JSON.parse(store.get(key)), legacy);
});

test('deux réceptions distinctes dans la même milliseconde restent distinctes et non lues', (t) => {
  t.mock.method(Date, 'now', () => 1000);
  recordNotification('Un joueur a acheté cet objet', 'info', { id: 'wall:1', cat: 'bastion' });
  markNotificationsRead();
  recordNotification('Un joueur a acheté cet objet', 'info', { id: 'wall:2', cat: 'bastion' });
  assert.equal(getNotificationHistory().length, 2);
  assert.equal(getUnreadNotificationCount(), 1);
});

test('notifyEvent : consigne catégorisé, « Rien » ne laisse aucune trace, la pause garde l’historique', () => {
  notifyEvent('loot', { message: 'Aldric a reçu 120 or.', type: 'success', page: 'characters', sub: 'c1/compte' });
  let [item] = getNotificationHistory();
  assert.equal(item.cat, 'loot');
  assert.equal(item.sub, 'c1/compte');

  setNotifPref('quest', 'off');
  notifyEvent('quest', { message: 'Quête terminée : la crypte.' });
  assert.equal(getNotificationHistory().length, 1, 'catégorie coupée');

  setNotifPaused(true);
  notifyEvent('achievement', { message: 'Nouveau haut-fait : Pourfendeur.' });
  [item] = getNotificationHistory();
  assert.equal(item.cat, 'achievement', 'en pause, l’événement reste consigné');
  setNotifPaused(false);
});

test('texte du toast : icône de la catégorie en tête, jamais en double', () => {
  assert.equal(eventToastText('quest', 'Quête terminée : X.'), '🧭 Quête terminée : X.');
  assert.equal(eventToastText('quest', '🧭 Quête terminée : X.'), '🧭 Quête terminée : X.');
  assert.equal(eventToastText('inconnue', 'Texte'), 'Texte');
});

test('préférences : écart aux défauts, retour aux défauts, pause par utilisateur', () => {
  assert.equal(hasCustomNotifPrefs(), false);
  setNotifPref('loot', 'inapp'); // = défaut : pas un écart
  assert.equal(hasCustomNotifPrefs(), false);
  setNotifPref('loot', 'off');
  assert.equal(hasCustomNotifPrefs(), true);
  resetNotifPrefs();
  assert.equal(hasCustomNotifPrefs(), false);

  assert.equal(isNotifPaused(), false);
  setNotifPaused(true);
  assert.equal(isNotifPaused(), true);
  STATE.user = { uid: 'u2' };
  assert.equal(isNotifPaused(), false, 'la pause est propre à l’utilisateur');
  STATE.user = { uid: 'u1' };
  setNotifPaused(false);
  assert.equal(isNotifPaused(), false);
});
