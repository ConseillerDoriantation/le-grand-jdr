import test from 'node:test';
import assert from 'node:assert/strict';
import { rankTableMatches } from '../assets/js/features/vtt/vtt-finder.js';

test('La recherche de table privilégie le nom exact, puis son début, puis le contexte', () => {
  const items = [
    {title:'Nils', meta:'Léa (relais) · Réserve'},
    {title:'Dame Léa'},
    {title:'Léandre', keywords:'paladin'},
    {title:'Léa'},
    {title:'Soldat', keywords:'Léa archer'},
  ];
  const names = q => rankTableMatches(items,q).map(it => it.title);
  assert.deepEqual(names(' LEA '),['Léa','Léandre','Dame Léa','Nils','Soldat']);
  assert.deepEqual(names('réserve  lea'),['Nils']);
  assert.deepEqual(names('LEA archer'),['Soldat']);
  assert.deepEqual(names('FOUDRE'),[]);
  assert.deepEqual(names(' '),items.map(it=>it.title));
});
