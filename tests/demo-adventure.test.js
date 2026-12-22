import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { buildDemoCampaign, DEMO_MAP } from '../assets/js/features/demo-adventure.js';

const root = new URL('../', import.meta.url);
const read = path => readFileSync(new URL(path, root), 'utf8');
const rules = read('docs/firestore-rules.md');
const demo = buildDemoCampaign({ uid: 'mj1', pseudo: 'Alia', mapUrl: 'https://exemple.test/carte.webp' });
const cols = demo.collections;

test('la démo est un backup que l import accepte, sans collection Premium', () => {
  const exported = read('assets/js/data/firestore.js').match(/CAMPAIGN_EXPORT_COLLECTIONS = \[([\s\S]*?)\];/)[1];
  const adventureRules = rules.slice(rules.indexOf('match /adventures/{adventureId} {'));
  for (const col of Object.keys(cols)) {
    assert.ok(exported.includes(`'${col}'`), `${col} n'est pas restaurable`);
    const rule = adventureRules.split(`match /${col}/{`)[1]?.slice(0, 260) || '';
    assert.doesNotMatch(rule.split('match /')[0], /premiumFeature(Write)?Allowed/, `${col} est réservée au Premium`);
  }
});

test('la scène de démo n envoie aucun champ VTT avancé', () => {
  const advanced = JSON.parse(rules.match(/function vttAdvancedFields\(\) \{\s*return (\[[^\]]*\])/)[1]);
  for (const page of cols.vttPages) assert.deepEqual(advanced.filter(key => key in page), []);
  assert.equal(cols.vttPages[0].backgroundImages[0].url, 'https://exemple.test/carte.webp');
  assert.ok(existsSync(new URL(DEMO_MAP.replace('./', ''), root)), 'la carte de démo doit être livrée');
});

test('chaque référence de la démo existe et chaque pion est sur la carte', () => {
  const ids = col => new Set(cols[col].map(d => d.id));
  const [page] = cols.vttPages;
  assert.equal(cols.vtt.find(d => d.id === 'session').activePageId, page.id);
  const taken = new Set();
  for (const t of cols.vttTokens) {
    assert.equal(t.pageId, page.id);
    assert.ok(t.col >= 0 && t.col < page.cols && t.row >= 0 && t.row < page.rows, t.name);
    assert.ok(!taken.has(`${t.col}:${t.row}`), `${t.name} partage sa case`);
    taken.add(`${t.col}:${t.row}`);
    if (t.characterId) assert.equal(t.id, `auto_c_${t.characterId}`);
    assert.ok(t.characterId ? ids('characters').has(t.characterId) : ids('bestiary').has(t.beastId), t.name);
  }
  assert.ok(ids('story').has(cols.quests[0].missionId));
  for (const p of cols.quests[0].participants) assert.ok(ids('characters').has(p.charId));
  for (const [col, docs] of Object.entries(cols)) assert.equal(ids(col).size, docs.length, `${col} : identifiants en double`);
});

test('les personnages appartiennent au MJ et aucun champ n est indéfini', () => {
  for (const c of cols.characters) assert.equal(c.uid, 'mj1');
  const walk = (value, path) => {
    assert.notEqual(value, undefined, `${path} est indéfini : Firestore refuserait l'écriture`);
    if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) walk(child, `${path}.${key}`);
  };
  walk(cols, 'demo');
});

test('hors Premium, une scène créée ou modifiée part sans les champs avancés', () => {
  const vtt = read('assets/js/features/vtt/vtt.js');
  assert.match(vtt, /function _sceneForPlan\(scene\) \{\s*if \(_vttAdvancedPremium\(\)\) return scene;/);
  assert.equal((vtt.match(/addDoc\(_pgsCol\(\),\s*_sceneForPlan\(/g) || []).length, (vtt.match(/addDoc\(_pgsCol\(\)/g) || []).length);
  assert.match(vtt, /const patch = _sceneForPlan\(\{name,folder/);
  assert.match(vtt, /\.\.\._sceneForPlan\(scene\)/);
});
