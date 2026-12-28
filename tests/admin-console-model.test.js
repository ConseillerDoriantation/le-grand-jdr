import test from 'node:test';
import assert from 'node:assert/strict';
import { pendingSpellRows, reviewPendingSpells, filterPlayers, inboxGroups, indexRequests, matching } from '../assets/js/features/admin-console-model.js';

const pending = { id: 'ice', nom: 'Lance de givre', mjValidation: 'pending', actif: false, mjReviewed: { pm: 4 } };
const request = (s, idx = 0) => ({ spellId: s.id, idx, snapshot: JSON.stringify(s) });

test('Console MJ : le sort est suivi par identifiant après un réordonnancement', () => {
  const other = { ...pending, id:'other' };
  const result = reviewPendingSpells([other, pending], [request(pending)]);
  assert.equal(result.count, 1);
  assert.equal(result.deck[0], other);
  assert.equal(result.deck[1].mjValidation, 'ok');
  assert.equal(result.deck[1].mjValidated, true);
  assert.equal(result.deck[1].actif, false);
  assert.ok(!('mjReviewed' in result.deck[1]));
  assert.equal(pending.mjValidation, 'pending');
});

test('Console MJ : pas de validation accidentelle en cas de modification, de refus ou de disparition', () => {
  for (const deck of [
    [{ ...pending, pm: 1 }], [{ ...pending, id:'replacement' }],
    [{ ...pending, mjValidation:'no' }], [],
  ]) {
    const result = reviewPendingSpells(deck, [request(pending)]);
    assert.equal(result.count, 0);
    assert.deepEqual(result.deck, deck);
  }
});

test('Console MJ : anciens sorts sans id, toujours prêts et validation groupée', () => {
  const legacy = { nom:'Refuge', mjValidated:false, alwaysPrepared:true };
  const requests = [request(legacy), request(legacy), request(pending, 1)];
  const result = reviewPendingSpells([legacy, pending], requests);
  assert.equal(result.count, 2);
  assert.equal(result.deck[0].actif, true);
  assert.equal(result.deck[1].actif, false);
  assert.equal(reviewPendingSpells([pending, legacy], [request(legacy)]).count, 0);
});

test('Console MJ : deux copies de même identifiant restent deux demandes indépendantes', () => {
  const deck = [pending, { ...pending, pm:5 }];
  const rows = pendingSpellRows({ id:'c1', deck_sorts:deck });
  assert.notEqual(rows[0].id, rows[1].id);
  const req = { ...rows[1], snapshot:JSON.stringify(deck[1]) };
  const saved = reviewPendingSpells(deck, [req]);
  assert.equal(saved.deck[0], pending);
  assert.equal(saved.deck[1].mjValidation, 'ok');
  assert.equal(reviewPendingSpells([...deck].reverse(), [req]).count, 0);
});

test('Console MJ : refuser le bon sort désactive même un sort toujours prêt et transmet sa note', () => {
  const ready = { ...pending, actif:true, alwaysPrepared:true, mjNotes:'Première note' };
  const untouched = { ...pending, id:'other' };
  const result = reviewPendingSpells([untouched, ready], [{ ...request(ready), note:'  Réduis la portée.  ' }], 'no');
  assert.equal(result.count, 1);
  assert.equal(result.deck[0], untouched);
  assert.equal(result.deck[1].mjValidation, 'no');
  assert.equal(result.deck[1].mjValidated, false);
  assert.equal(result.deck[1].actif, false);
  assert.equal(result.deck[1].mjNotes, 'Réduis la portée.');
  assert.ok(!('mjReviewed' in result.deck[1]));
  assert.equal(ready.actif, true);
  assert.equal(reviewPendingSpells([{ ...ready, pm:2 }], [request(ready)], 'no').count, 0);
});

test('Console MJ : seule une note explicitement modifiée remplace la précédente', () => {
  const before = { ...pending, mjNotes:'Conseil' };
  assert.equal(reviewPendingSpells([before], [request(before)]).deck[0].mjNotes, 'Conseil');
  assert.equal(reviewPendingSpells([before], [{ ...request(before), note:'' }]).deck[0].mjNotes, '');
});

test('Console MJ : la recherche de la file délimite les compteurs et les sorts à valider', () => {
  const ice = { title:'Lance de givre', who:'Alysanne · Élise', spell:{ ...request(pending), runes:['Puissance'] } };
  const other = { ...pending, id:'other', nom:'Braise' };
  const fire = { title:other.nom, who:'Gunnar · Nicolas', spell:request(other, 1) };
  const check = { title:'Jeton à réassocier', who:'Alysanne · Port', detail:'Compte : Élise' };
  const items = [ice, fire, check];
  assert.deepEqual(inboxGroups(items), { all:items, spells:[ice,fire], checks:[check] });
  assert.deepEqual(inboxGroups(items, 'elise'), { all:[ice,check], spells:[ice], checks:[check] });
  const result = inboxGroups(items, 'aly puissance');
  assert.deepEqual(result.all, [ice]);
  const { deck } = reviewPendingSpells([pending, other], result.spells.map(i => i.spell));
  assert.equal(deck[0].mjValidation, 'ok');
  assert.equal(deck[1], other);
  assert.deepEqual(inboxGroups(items, 'inexistant'), { all:[], spells:[], checks:[] });
});

test('Console MJ : le registre regroupe les différents signalements sans doubler une demande commune', () => {
  const items = [{ uid:'a', sec:'sorts' }, { uid:'a', sec:'vtt' }, { uids:['a','a','b'], sec:'comptes' }, { sec:'quetes' }];
  const index = indexRequests(items);
  assert.deepEqual(index.get('a'), items.slice(0,3));
  assert.deepEqual(index.get('b'), [items[2]]);
  assert.equal(index.size, 2);
});

test('Console MJ : le filtre combine accents, classe et nom de sort sans exclure les comptes sans fiche', () => {
  const members = [
    { pseudo:'Sacha', chars:[{ nom:'Alysanne', classe:'Rôdeuse' }], issues:[{ title:'Pas de brume' }] },
    { pseudo:'Élodie', chars:[], issues:[{ title:'Joueur sans personnage' }] },
    { pseudo:'Martin', chars:[], issues:[] },
  ];
  assert.deepEqual(filterPlayers(members, { query:'BRUME rodeuse' }), [members[0]]);
  assert.deepEqual(filterPlayers(members, { query:'elo', pending:true }), [members[1]]);
  assert.deepEqual(filterPlayers(members, { pending:true }), [members[1], members[0]]);
  assert.equal(filterPlayers(members, { query:'martin', pending:true }).length, 0);
  assert.equal(members[0].pseudo, 'Sacha');
  assert.equal(matching(' degats  combat ')('Combat', 'Types de dégâts'), true);
});

test('Console MJ : le tri par rôle place les MJ en tête', () => {
  const rows = ['joueur','mj'].map(role => ({ role, pseudo: role, chars: [], issues: [] }));
  assert.equal(filterPlayers(rows, { sort:'role' })[0].role, 'mj');
});
