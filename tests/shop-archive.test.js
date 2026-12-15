import test from 'node:test';
import assert from 'node:assert/strict';
import { exportShopArchive, shopArchiveGroups, readShopArchive, shopArchiveBatches } from '../assets/js/shared/shop-archive.js';
import { itemSymbolName } from '../assets/js/features/shop-visuals.js';

test('catalogue : transfert des articles, des images et de la lecture sans recopier les droits', async () => {
  const cat = { id:'r1', nom:'Livres', template:'classique', image:'img1', imageFocus:{x:14,y:72}, masquee:true };
  const groups = shopArchiveGroups([cat], [
    { id:'doc', nom:'Journal', hasReadableContent:true, categorieId:'r1', acces:['uid'] },
    { id:'e', nom:'Non lié', categorieId:'ancien', template:'bijou', statsBonus:{sa:2}, traits:['A'], nonRecyclableTraits:['A'], actions:[{nom:'Lueur'}] },
  ]);
  assert.equal(groups[1].nom, 'Non classé');
  const reads = [];
  const file = await exportShopArchive(groups, id => {
    reads.push(id);
    return { title:'Titre privé', html:'<p>texte</p>' };
  });
  assert.deepEqual(reads, ['doc']);
  const imported = readShopArchive(file, [cat], html => html.replace('texte', 'relu'));
  let n = 0;
  const [writes] = shopArchiveBatches(imported, 6, () => 'new' + (++n));
  assert.equal(writes.length, 5);
  assert.equal(writes[0].data.nom, 'Livres (copie)');
  assert.deepEqual(writes[0].data.imageFocus, cat.imageFocus);
  assert.equal(writes[0].data.masquee, true);
  assert.equal(writes[1].data.categorieId, writes[0].id);
  assert.equal(writes[1].data.acces, undefined);
  assert.equal(writes[1].data.readableContent, undefined);
  assert.equal(writes[1].data.hasReadableContent, true);
  assert.equal(writes[2].id, writes[1].id);
  assert.equal(writes[2].col, 'shopContent');
  assert.equal(writes[2].data.html, '<p>relu</p>');
  assert.equal(writes[4].data.actions[0].nom, 'Lueur');
  assert.deepEqual(writes[4].data.nonRecyclableTraits, ['A']);
  assert.deepEqual(writes[4].data.statsBonus, { sa:2 });
  await assert.rejects(exportShopArchive(groups, () => null), /Journal/);
});

test('catalogue : fichiers historiques, reprise par lots et validation avant transfert', () => {
  const cat = { nom:'Équipement', template:'armure', items:[{nom:'Plastron', ca:1}] };
  const [legacy] = readShopArchive({version:1, categories:[cat]}, [], s => s);
  assert.equal(legacy.items[0].template, 'armure');
  assert.throws(() => readShopArchive({ categories:[{ nom:'X', items:[{}] }] }, []), /incomplet/);
  const items = Array.from({ length:398 }, (_, i) => ({ nom:String(i) }));
  items.push({ nom:'Journal', readableContent:'Note' });
  let n = 0;
  const batches = shopArchiveBatches([{ ...cat, items }], 0, () => String(n++));
  assert.deepEqual(batches.map(batch => batch.length), [399, 2]);
  assert.equal(batches[1][0].id, batches[1][1].id);
  items.push({ nom:'Lourd', image:'à'.repeat(510000) });
  assert.throws(() => shopArchiveBatches([{ ...cat, items }], 0, () => String(n++)), /Lourd/);
});

test('catalogue : pictogramme sans illustration selon le type réel', () => {
  assert.equal(itemSymbolName({ nom:'Le faucon', format:'Arc', template:'arme' }), 'bow');
  assert.equal(itemSymbolName({ nom:'Tome I', hasReadableContent:true }), 'book');
  assert.equal(itemSymbolName({ nom:'Élixir' }), 'flask');
});
