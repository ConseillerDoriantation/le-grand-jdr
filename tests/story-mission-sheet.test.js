import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const root = new URL('../', import.meta.url);
const story = readFileSync(new URL('assets/js/features/story.js', root), 'utf8');
const sheet = readFileSync(new URL('assets/js/features/story-mission-sheet.js', root), 'utf8');
const css = readFileSync(new URL('assets/css/histoire.css', root), 'utf8');

test('lecture création et édition passent par la même fiche mission', () => {
  assert.match(story, /import \{ openMissionSheet \} from '\.\/story-mission-sheet\.js'/);
  assert.match(story, /async function openStoryDetail\(id\)[\s\S]*openMissionSheet\(id \|\| null/);
  assert.match(story, /async function openStoryModal\(item = null\)[\s\S]*openStoryDetail/);
  assert.match(sheet, /function sheetHtml\(item\)/);
  assert.match(sheet, /MM\.draft = true/);
});

test('la fiche garde un en-tête fixe et passe de deux colonnes à une colonne sur petit écran', () => {
  assert.match(sheet, /class="mm-head"/);
  assert.match(sheet, /class="mm-main"/);
  assert.match(sheet, /class="mm-side"/);
  assert.match(css, /\.modal:has\(\.mm\)[^{]*\{[^}]*width:min\(1140px/);
  assert.match(css, /\.mm-body\s*\{[^}]*grid-template-columns:minmax\(0,1fr\) clamp\(315px,30%,358px\)/);
  assert.match(css, /@media \(max-width:900px\)[\s\S]*?\.mm-body\s*\{ display:block; overflow:auto/);
  assert.match(css, /@media \(max-width:640px\)[\s\S]*?\.modal:has\(\.mm\)[^{]*\{[^}]*height:100dvh/);
});

test('les groupes restent inline et les sélecteurs restent dans la fiche', () => {
  for (const marker of [
    'group-status', 'group-range', 'group-commit', 'member-add',
    'member-remove', 'group-delete-confirm', 'mm-pop-layer',
  ]) assert.ok(sheet.includes(marker), marker);
  assert.match(sheet, /bindScopedActions\('mm', handlers\)/);
  assert.doesNotMatch(sheet, /confirmModal|promptModal/);
});

test('les recherches des menus conservent le curseur pendant le filtrage', () => {
  assert.match(sheet, /function paintMenu\(\{ preserveSearch = false \} = \{\}\)/);
  assert.match(sheet, /if \(preserveSearch && oldList\) \{[^}]*oldList\.replaceChildren\(\.\.\.list\.childNodes\)[^}]*return;/);
  assert.doesNotMatch(sheet, /layer\.innerHTML\s*=\s*menuOptionsHtml/);
  assert.match(sheet, /'menu-search': el => \{ MM\.query = el\.value; paintMenu\(\{ preserveSearch: true \}\); \}/);
});

test('la fiche réutilise le cache Firestore et synchronise les participants après adhésion', () => {
  assert.match(sheet, /getCachedCollection\('story'\)/);
  assert.match(sheet, /getCachedCollection\('quests'\)/);
  assert.match(sheet, /storyParticipantsFromGroups/);
  assert.match(sheet, /if \(admin\) await syncParticipants\(item\.id\)/);
  assert.match(sheet, /await updateQuestMembership\(group.id,changed,\{ remove \}\)/);
  assert.doesNotMatch(sheet, /config\/firebase\.js/);
});

test('le recadrage de couverture reste une sous-modale en ratio quatre tiers', () => {
  assert.match(sheet, /pushModal\('Image de la mission'/);
  assert.match(sheet, /ratio: \{ w: 4, h: 3 \}/);
  assert.match(sheet, /attachDropAndCrop/);
});

// Rejouer le cycle réel de la fiche en contrôlant les résolutions des écritures.
function saveHarness(write) {
  const MM = { item:{id:'m9'}, pending:0, failed:new Set(), edits:new Map() };
  const ctx = {
    MM, STATE:{isAdmin:true}, current:()=>MM.item, groupById:id=>id === 'g2' ? {missionId:'m9'} : null,
    document:{ querySelector:()=>true }, saveState:state=>{MM.save=state;},
    updateInCol:write, paintSave(){}, notifySaveError(){},
  };
  runInNewContext(sheet.slice(sheet.indexOf('async function persist('),sheet.indexOf('async function ensureData(')),ctx);
  return ctx;
}

test('la fiche attend les écritures et préserve uniquement les champs refusés avant de changer de mission', async () => {
  let fail = true, left = 0;
  const calls = [];
  const ctx = saveHarness(async (table,id,patch) => {
    calls.push([table,id,Object.keys(patch).join(',')]);
    if (fail && id === 'g2') throw Error('hors ligne');
  });
  const a = ctx.saveEdit({field:'description',value:'Un détour'});
  const b = ctx.saveEdit({group:'g2',field:'notesReussite',value:'La porte bleue'});
  assert.equal(ctx.delayLeaving(()=>left++),true);
  assert.deepEqual(await Promise.all([a,b]),[true,false]);
  assert.equal(left,0);
  assert.equal(ctx.MM.save,'error');
  assert.equal(ctx.MM.edits.size,1);
  const retry = ctx.MM.edits.get('g2:notesReussite');
  assert.equal(retry.value,'La porte bleue');
  fail = false;
  await ctx.saveEdit({...retry});
  assert.equal(ctx.MM.save,'saved');
  assert.equal(ctx.MM.edits.size,0);
  assert.equal(left,1);
  assert.deepEqual(calls,[
    ['story','m9','description'],['quests','g2','notesReussite'],['quests','g2','notesReussite'],
  ]);
});

test('la réponse obsolète du même champ ne rétablit pas une ancienne valeur', async () => {
  let rejectOld;
  const ctx = saveHarness((table,id,data) => data.lieu === 'ancien'
    ? new Promise((ok,no)=>{ rejectOld = no; }) : Promise.resolve());
  const old = ctx.saveEdit({field:'lieu',value:'ancien'});
  await ctx.saveEdit({field:'lieu',value:'nouveau'});
  assert.equal(ctx.MM.save,'saving');
  rejectOld(Error('périmé'));
  await old;
  assert.equal(ctx.MM.save,'saved');
  assert.equal(ctx.MM.edits.size,0);
  assert.equal(ctx.MM.pending,0);
  assert.equal(ctx.delayLeaving(()=>assert.fail()),false);
});
