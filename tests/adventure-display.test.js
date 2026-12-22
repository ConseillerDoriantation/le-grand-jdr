import test from 'node:test';
import assert from 'node:assert/strict';
import {
  adventureColor, adventureMembers, adventureMonogram, adventureRole, adventureChoice, adventureSearchKey,
} from '../assets/js/shared/adventure-display.js';

const table = {
  id: 'avalon', nom: 'Les Brumes d’Avalon', createdBy: 'lea',
  admins: ['lea', 'alex'], players: ['camille'], accessList: ['lea', 'alex', 'camille', 'max'],
};

test('un même emblème dans le sélecteur et la page, sans articles ni initiales en trop', () => {
  assert.equal(adventureMonogram(table.nom), 'BA');
  assert.equal(adventureMonogram('La Chute des Dieux'), 'CD');
  assert.equal(adventureMonogram("L'été des âmes"), 'ÉÂ');
  assert.equal(adventureMonogram('  '), '?');
  assert.equal(adventureMonogram('Grimorium'), 'G');
  assert.equal(adventureColor({ ...table, color: '#AAb6E4' }), '#aab6e4');
  assert.equal(adventureColor(table), adventureColor({ ...table, nom: 'Nouveau nom' }));
});

test('la recherche accepte les accents et apostrophes françaises ou droites', () => {
  assert.ok(adventureSearchKey(table.nom).includes(adventureSearchKey("brumes   d'avalon")));
  assert.equal(adventureSearchKey('  Léa  '), 'lea');
  assert.equal(adventureSearchKey(null), '');
});

test('les membres cumulant plusieurs rôles ne sont pas comptés deux fois', () => {
  assert.deepEqual(adventureMembers(table), ['lea', 'alex', 'camille', 'max']);
  assert.deepEqual(adventureMembers({ admins: null, players: ['camille', null] }), ['camille']);
  assert.equal(adventureRole(table, 'lea'), 'Créateur');
  assert.equal(adventureRole(table, 'alex'), 'MJ');
  assert.equal(adventureRole(table, 'camille'), 'Joueur');
});

test('l’aventure actuelle est un repère non cliquable, le choix reste immédiat pour les autres', () => {
  const active = adventureChoice(table, 'lea', { current: true });
  assert.match(active, /aria-current="true"/);
  assert.match(active, /4 membres/);
  assert.doesNotMatch(active, /<button|data-action/);
  const choice = adventureChoice({ ...table, status: 'archived' }, 'camille');
  assert.match(choice, /data-action="_advSwitchPick" data-id="avalon"/);
  assert.match(choice, /Joueur · 4 membres · Archivée/);
  assert.match(adventureChoice(table, 'alex', { initial: true }), /data-action="pickAdventure"/);
});

test('la personnalisation reste du texte, même pour les campagnes importées', () => {
  const raw = { ...table, nom: '<b>Titre</b> & "Dragon"', id: 'a" x="1', color: '#123456; color: red' };
  const rendered = adventureChoice(raw, 'lea');
  assert.match(rendered, /&lt;b&gt;Titre&lt;\/b&gt; &amp; &quot;Dragon&quot;/);
  assert.match(rendered, /data-id="a&quot; x=&quot;1"/);
  assert.match(adventureColor(raw), /^#[a-f0-9]{6}$/);
  assert.doesNotMatch(rendered, /<b>|; color: red/);
});
