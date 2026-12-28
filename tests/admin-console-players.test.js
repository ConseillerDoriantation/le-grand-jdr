import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const pages = readFileSync(new URL('../assets/js/features/admin-console.js', import.meta.url), 'utf8');
const css = readFileSync(new URL('../assets/css/admin.css', import.meta.url), 'utf8');

test('la Console MJ affiche le portrait réellement choisi par chaque compte', () => {
  assert.match(pages, /u\.avatarIcon \|\| memberProfile\.avatarIcon/);
  assert.match(pages, /avatar:\s*avatarRaw \? resolveAvatarUrl\(avatarRaw\) : ''/);
  assert.match(pages, /class="cmj-av"[\s\S]*\$\{avatar\}/);
  assert.match(css, /\.cmj-av img\s*\{[^}]*object-fit:\s*cover/s);
});

test('la console garde une navigation commune sans masquer le bandeau de l’aventure', () => {
  const bar = pages.slice(pages.indexOf('function renderBar('), pages.indexOf('function empty('));
  assert.equal(pages.match(/<nav aria-label="Console MJ">/g)?.length, 1);
  for (const tab of ['settings', 'todo', 'players']) assert.ok(bar.includes(`tabLink('${tab}'`));
  assert.match(bar, /data-input="cmjSearch"/);
  const change = pages.slice(pages.indexOf('function _cmjSetTab('), pages.indexOf('function scrollToRequest('));
  assert.doesNotMatch(change, /scrollIntoView|window\.scrollTo/);
});

test('les filtres du registre restent en dehors des résultats remplacés', () => {
  const roster = pages.slice(pages.indexOf('function renderPlayers('), pages.indexOf('function _cmjRender('));
  assert.match(roster, /data-filter="all"[\s\S]*data-filter="pending"[\s\S]*id="cmj-results"/);
  const filter = pages.slice(pages.indexOf('function filterPlayersByPending('), pages.indexOf('function togglePin('));
  assert.match(filter, /updateResults\(/);
  assert.doesNotMatch(filter, /_cmjRender\(|_cmjSetTab\(/);
});

test('À traiter reste une liste sans sélection automatique ni second panneau de lecture', () => {
  const inbox = pages.slice(pages.indexOf('function renderInbox('), pages.indexOf('function playerStatus('));
  assert.match(inbox, /cmj-worklist[\s\S]*renderSpells\(groups.spells\)[\s\S]*renderChecks\(groups.checks\)/);
  assert.doesNotMatch(inbox, /cmj-split|renderQueue\(|items\[0\]|\.selected\s*=/);
  const row = pages.slice(pages.indexOf('function spellRow('), pages.indexOf('function renderSpells('));
  assert.match(row, /aria-expanded[\s\S]*open \? renderReview\(i\) : ''/);
  assert.doesNotMatch(pages, /_openSpellReview|\.is-main'\)\?\.click\(/);
});

test('le profil dénormalisé sert de repli sans nouvelle lecture Firestore', () => {
  assert.match(pages, /const memberProfileRaw = profiles\[uid\]/);
  assert.doesNotMatch(pages, /loadCollection\(['"]users['"]\)/);
});
