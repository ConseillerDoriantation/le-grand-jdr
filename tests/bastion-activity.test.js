import test from 'node:test';
import assert from 'node:assert/strict';
import { bastionActivity } from '../assets/js/shared/bastion-activity.js';

const keep = { roomCatalog: [{ slug: 'forge', nom: 'Forge' }] };

test('Bastion : la chronique et le signal ignorent les réglages MJ et les données inutilisables', () => {
  const hidden = ['mj_adjust', 'edit_catalog', 'reset'].map(type => ({ type, msg: 'admin', ts: 600 }));
  const historique = [...hidden, null, { msg: 'Ancien' }, { msg: 'Sans date', ts: 'inconnu' }];
  const expected = { latest: 0, recent: [] };
  assert.deepEqual(bastionActivity({ ...keep, historique }), expected);
  assert.deepEqual(bastionActivity({ historique: {}, roomCatalog: {} }, null), expected);
  assert.deepEqual(bastionActivity(null, [{ amount: 5, updatedAt: 200 }]), expected);
});

test('Bastion : les trois derniers mouvements mènent au bon onglet sans confondre versement et cumul', () => {
  const historique = [
    { type: 'depot', msg: '💰 Léa dépose 20 or', ts: 10 },
    { type: 'retrait_item', msg: '📤 Sorn retire 1 potion', ts: 40 },
    { type: 'construction', msg: '🛠️ Salle ouverte', ts: 20 },
  ];
  const investments = [
    { roomSlug: 'forge', amount: 800, createdAt: 5, updatedAt: 30, uid: 'joueur', charName: 'Aelyra' },
    { roomSlug: 'inconnue', amount: 500, updatedAt: 70 },
    { roomSlug: 'forge', amount: 0, updatedAt: 80 },
  ];
  assert.deepEqual(bastionActivity({ ...keep, historique }, investments, 'moi'), {
    latest: 40,
    recent: [
      { ts: 40, label: 'Sorn retire 1 potion', route: 'coffre' },
      { ts: 30, label: 'Aelyra a cotisé · Forge', route: 'room:forge' },
      { ts: 20, label: 'Salle ouverte', route: 'apercu' },
    ],
  });
});

test('Bastion : ma cotisation et mon transfert sont visibles mais ne déclenchent pas ma pastille', () => {
  const bastion = { ...keep, lastGoldTransfer: { id: 'm1', uid: 'moi' },
    historique: [{ type: 'depot', msg: 'Dépôt', ts: 90, transferId: 'm1' }] };
  const investments = [{ roomSlug: 'forge', amount: 20, uid: 'moi', createdAt: 100 }];
  const mine = bastionActivity(bastion, investments, 'moi');
  assert.equal(mine.latest, 0);
  assert.equal(mine.recent.length, 2);
  assert.equal(bastionActivity(bastion, investments, 'autre').latest, 100);
});
