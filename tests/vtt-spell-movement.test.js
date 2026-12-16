import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const spells = readFileSync(new URL('../assets/js/features/characters/spells.js', import.meta.url), 'utf8');
const vtt = readFileSync(new URL('../assets/js/features/vtt/vtt.js', import.meta.url), 'utf8');

test('la forge configure le jet de sauvegarde des déplacements imposés', () => {
  assert.match(spells, /id="s-depl-save-stat"/);
  assert.match(spells, /id="s-depl-save-dc"/);
  assert.match(spells, /_deplSaveStatEdit = s\?\.deplacement\?\.saveStat \|\| 'dexterite'/);
  assert.match(spells, /_deplSaveDCEdit = Math\.max\(1, parseInt\(s\?\.deplacement\?\.saveDC, 10\) \|\| 11\)/);
  assert.match(spells, /return \{ mode, saveStat, saveDC \}/);
});

test('les anciens sorts de déplacement utilisent Dextérité DD 11 par défaut', () => {
  assert.match(vtt, /saveStat: s\.deplacement\?\.saveStat \|\| 'dexterite'/);
  assert.match(vtt, /parseInt\(s\.deplacement\?\.saveDC, 10\) \|\| 11/);
  assert.match(vtt, /_vttRollMovementSave\(tgt, opt, d, cast\)/);
  assert.match(vtt, /passed: d20 === 20 \|\| \(d20 !== 1 && total >= saveDC\)/);
});

test('une sauvegarde de déplacement avec désavantage garde le plus bas des deux d20', async () => {
  const body = vtt.match(/^async function _vttRollMovementSave\([\s\S]*?^\}/m)?.[0];
  assert.ok(body);
  const dice = [16, 5];
  const roll = runInNewContext(`${body}\n_vttRollMovementSave`, {
    Math: { max: Math.max, min: Math.min, floor: Math.floor, random: () => (dice.shift() - 0.5) / 20 },
    _savingThrowRollMode: (_target, stat) => {
      assert.equal(stat, 'dexterite');
      return 'disadvantage';
    },
    _characterForToken: () => null,
    _tokenStatMod: () => 2,
    _consumeLuckyReroll: async () => null,
  });
  const result = await roll({ id: 'target' }, {}, {});
  assert.equal(result.d20, 5);
  assert.equal(result.total, 7);
  assert.equal(result.passed, false);
  assert.deepEqual([...result.d20rolls], [16, 5]);
  assert.equal(result.rollMode, 'disadvantage');
});

test('les déplacements publient le lancement, le résultat et restent annulables', () => {
  assert.match(vtt, /const undo = _captureUndoSnapshot\(srcId, \[tgtId\], \{[\s\S]*positionIds: \[tgtId\], cooldownIds: \[srcId\]/);
  assert.match(vtt, /_vttPublishMovementCast\(src, \[tgtId\], opt, undo/);
  assert.match(vtt, /_vttPublishMovementSave\(tgt, opt, save/);
  assert.match(vtt, /positions\.has\(id\) \? \{[\s\S]*col: t\.col[\s\S]*row: t\.row/);
  assert.match(vtt, /patch\.col = st\.col[\s\S]*patch\.row = st\.row/);
});

test('un échec du JS programme le déplacement avec la dépense, sans effet local ni journal si le lot échoue', async () => {
  const body = vtt.match(/^async function _vttCastPushPull\([\s\S]*?^\}/m)?.[0];
  assert.ok(body);
  for (const [passed,accepted,expected,anchored] of [
    [false,true,[],true], // Stabilité : ni dépense, ni mouvement, ni faux jet
    [true,true, ['commit','cast','save']],
    [false,true,['prepare:4','commit','move:4','cast','save']],
    [false,false,['prepare:4','commit']],
  ]) {
    const trace = [];
    const cast = runInNewContext(`${body}\n_vttCastPushPull`,{
      VS:{tokens:{a:{data:{id:'a'}},b:{data:{id:'b',name:'Cible'}}}},
      _isAimTargetInRange:()=>true, _captureUndoSnapshot:()=>({}),
      _runeBuff:(_target,kind)=>anchored && kind === 'anchor',
      _tokRef:id=>id, _live:()=>({}), showNotif:()=>{}, plural:n=>String(n),
      _prepareDirectCast:()=>({
        patchToken:(id,d)=>{ assert.equal(id,'b'); trace.push('prepare:'+d.col); },
        commit:async()=>{ trace.push('commit'); return accepted; },
      }),
      _vttRollMovementSave:async()=>({passed,saveDC:14}),
      _forcedDestination:()=>({col:4,row:5,moved:2}),
      _vttSetTokenGridPosition:(t,col)=>trace.push('move:'+col),
      _vttMovementStatLabel:()=> 'For', _applyCastStatsDelta:()=>({}),
      _vttPublishMovementCast:async()=>trace.push('cast'),
      _vttPublishMovementSave:async()=>trace.push('save'),
    });
    await cast('a','b',{},{mode:'push',cells:2});
    assert.deepEqual(trace,expected);
  }
});

test('le déplacement personnel lance un d20 et annonce réussite ou échec critique', () => {
  assert.match(vtt, /async function _vttRollSelfMovement/);
  assert.match(vtt, /fumble: d20 === 1/);
  assert.match(vtt, /Échec critique \(d20 = 1\) — déplacement personnel raté/);
  assert.match(vtt, /déplacement réussi de \$\{plural\(dist, 'case'\)\}/);
  assert.match(vtt, /Échec critique \(d20 = 1\) — échange de place raté/);
});
