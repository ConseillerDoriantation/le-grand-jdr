import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { runInNewContext } from 'node:vm';
import { frozenPawn, combatHold } from '../assets/js/features/vtt/vtt-combat-hold.js';
import { sameCharacterData } from '../assets/js/features/vtt/vtt-scene-state.js';

const layoutSource = fs.readFileSync(new URL('../assets/js/core/layout.js', import.meta.url), 'utf8');
const presenceSource = fs.readFileSync(new URL('../assets/js/features/vtt/vtt-presence.js', import.meta.url), 'utf8');
const layoutCss = fs.readFileSync(new URL('../assets/css/layout.css', import.meta.url), 'utf8');

test('la navigation distingue une session déclarée live de la simple présence', () => {
  assert.match(layoutSource, /dot\.classList\.toggle\('is-session-live', _sessionLive\)/);
  assert.match(layoutSource, /playBtn\?\.classList\.toggle\('is-session-live', _sessionLive\)/);
  assert.match(layoutSource, /mobileBtn\?\.classList\.toggle\('is-session-live', _sessionLive\)/);
  assert.match(layoutCss, /\.sidebar-play-dot\.is-session-live[\s\S]*background:\s*#ef4444/);
});

// Les vrais handlers de la régie et des tours, avec une table en mémoire.
const turns = fs.readFileSync(new URL('../assets/js/features/vtt/vtt-combat-turns.js',import.meta.url),'utf8');
function table({live=false, combat=false, fail=false} = {}) {
  const VS = { session:{live,statsSessionKey:live ? 'initial' : '',combat:{active:combat,round:combat ? 4 : 0}},tokens:{} };
  function button(id) {
    const text = {};
    return { id,dataset:{},isConnected:true,disabled:true,classList:{toggle(){}},querySelector:()=>text,
      setAttribute(k,v) {this[k]=v;}, removeAttribute(k) {delete this[k];} };
  }
  const status = button('vtt-session-btn'), fight = button('vtt-combat-btn');
  const batches = [], stats = [], epochs = [], confirm = [], notes = [];
  let prompt;
  const apply = ([key,value]) => { if (key === 'session') Object.assign(VS.session,value); };
  const ctx = {
    sameCharacterData,
    VS, STATE:{isAdmin:true, adventure:{id:'a'},user:{uid:'gm'}}, db:{},console,
    document:{getElementById:id=>[status,fight].find(el=>el.id===id)},
    bandPanel:()=>prompt, closeBandPanel:()=>{if(prompt) prompt.isConnected=false;prompt=null;},
    showBandPanel(name,anchor,title,body) {
      if (prompt) { ctx.closeBandPanel();return null; }
      const options = [...body.matchAll(/data-start="(\w+)"/g)].map(m=>({dataset:{start:m[1]}}));
      const select = body.includes('<select>') ? { value:'prep:g',selectedOptions:[{textContent:'Groupe'}] } : null;
      return prompt={dataset:{},isConnected:true,querySelector:q=>q==='select'?select:{},querySelectorAll:()=>options,options,select};
    },
    _esc:s=>s,refreshTableSessionBadge(){},tableSessionOptions:()=>[],selectedTableSession:()=>({link:{groupId:'g',missionId:'m'}}),
    confirmModal:async (message,options)=>{confirm.push(options.title);return false;},
    showNotif:msg=>notes.push(msg),_sesRef:()=>'session',_statusRef:()=>'status',serverTimestamp:()=>1,
    statsDateKey:()=>'date',makeStatsSessionKey:()=>'new',setActiveStatsSession(){},
    registerStatsSession:async s=>{stats.push(s);return true;},
    writeBatch:()=>{const ops=[];return {
      set:(ref,value)=>ops.push([ref,value]),commit:async()=>{
        if(fail) throw new Error('refus');
        batches.push(ops);ops.forEach(apply);
      }
    };},
    setDoc:async (ref,value)=>{const op=[ref,value];batches.push([op]);apply(op);},
    frozenPawn, combatHold, _requestPlayerReserve:()=>null, TURN_EPOCH_ENABLED:true, nextTurnEpoch:()=>8,
    _applyTurnEpoch:n=>epochs.push(n), effectRound:()=>0, newTurnClock:()=>({}),
  };
  runInNewContext(turns.slice(turns.indexOf('function _turnResetPatch')).replaceAll('export ', ''),ctx);
  runInNewContext('let _sessionUpdating=false;'+presenceSource.slice(presenceSource.indexOf('function _renderSessionBtn('),
    presenceSource.indexOf('async function _vttKickPresence(')),ctx);
  ctx._renderSessionBtn(true);
  const choose = action => prompt.options.find(item=>item.dataset.start===action).onclick();
  return {ctx,VS,status,fight,batches,stats,epochs,confirm,notes,choose,panel:()=>prompt};
}

test('groupe séparé : confirmer le tour commun, sans déplacer de joueur ni lancer un combat sur une confirmation périmée', async () => {
  const {ctx,VS,confirm,batches} = table({live:true});
  Object.assign(VS.session,{activePageId:'a',playerPages:{j:'b'}});
  let reserve = 0;
  ctx._requestPlayerReserve = () => { reserve++; };
  await ctx._vttStartCombat();
  assert.deepEqual(confirm,['Le groupe est séparé']);
  assert.equal(reserve,0);
  assert.equal(batches.length,0);
  ctx.confirmModal = async () => { VS.session.playerPages = {j:'c'}; return true; };
  await ctx._vttStartCombat();
  assert.equal(batches.length,0);
  ctx.confirmModal = async () => true;
  await ctx._vttStartCombat();
  assert.equal(batches.length,1);
  assert.equal(VS.session.combat.active,true);
  assert.deepEqual(VS.session.playerPages,{j:'c'});
});

test('ouvrir puis refermer les commandes ne crée ni direct, ni combat ; le choix seul reste hors séance', async () => {
  const t = table();
  assert.equal(t.status.querySelector('span').textContent,'Hors séance');
  t.ctx._vttSessionMenu();
  assert.deepEqual(t.panel().options.map(o=>o.dataset.start),['session']);
  t.ctx._vttSessionMenu();
  assert.equal(t.panel(),null);
  t.ctx._vttStartCombat();
  assert.equal(t.batches.length,0);
  await t.choose('combat');
  assert.equal(t.VS.session.live,false);
  assert.equal(t.VS.session.combat.round,1);
  assert.equal(t.stats.length,0);
  assert.equal(t.batches.length,1);
});

test('séance + combat : une seule validation du direct, de la pastille et du premier round', async () => {
  const t = table();
  t.ctx._vttStartCombat();
  await t.choose('session');
  assert.equal(t.batches.length,1);
  assert.deepEqual(t.batches[0].map(([key])=>key),['session','status']);
  assert.equal(t.batches[0][0][1].combat.round,1);
  assert.ok(t.batches[0].every(([,patch])=>patch.live));
  assert.equal(t.stats.length,1);
  assert.equal(t.stats[0].context.groupId,'g');
  assert.equal(t.status.querySelector('span').textContent,'Séance active');
  assert.deepEqual(t.epochs,[8]);
});

test('échec de lancement : aucun nouveau tour ni séance fantôme', async () => {
  const t = table({fail:true});
  t.ctx._vttStartCombat();
  await t.choose('session');
  assert.equal(t.VS.session.combat.active,false);
  assert.equal(t.VS.session.live,false);
  assert.equal(t.stats.length,0);
  assert.equal(t.epochs.length,0);
  assert.equal(t.status.disabled,false);
});

test('un second clic pendant le chargement ne lance pas un second combat', async () => {
  const t = table();
  let release;
  t.ctx._requestPlayerReserve = () => new Promise(resolve => { release = resolve; });
  t.ctx._vttStartCombat();
  const start = t.panel().options.find(o => o.dataset.start === 'session').onclick;
  const first = start();
  await start();
  assert.equal(t.batches.length,0);
  release(true);
  await first;
  assert.equal(t.batches.length,1);
  assert.equal(t.stats.length,1);
  assert.deepEqual(t.epochs,[8]);
});

test('choisir une séance libre est provisoire et ne change jamais le groupe du carnet', async () => {
  for (const action of ['combat','session']) {
    const t = table();
    const group = {key:'prep:g',name:'Les Veilleurs',group:{missionId:'m'},link:{groupId:'g',missionId:'m'}};
    t.ctx.tableSessionOptions = () => [group];
    t.ctx.selectedTableSession = (_, key) => key === 'prep:general' ? null : group;
    let prepWrites = 0;
    t.ctx.chooseTablePrep = () => { prepWrites++; };
    t.ctx._vttStartCombat();
    const {select} = t.panel();
    select.value = 'prep:general';
    select.onchange();
    await t.choose(action);
    assert.equal(prepWrites,0);
    assert.equal(t.VS.session.live,action === 'session');
    assert.equal(t.VS.session.sessionContext,action === 'session' ? null : undefined);
  }
});

test('un direct lancé par un autre MJ ou un groupe modifié pendant le chargement annulent la commande obsolète', async () => {
  for (const change of ['live','group']) {
    const t = table();
    t.ctx._requestPlayerReserve = async () => {
      if (change === 'live') Object.assign(t.VS.session,{live:true,statsSessionKey:'autre'});
      else t.ctx.selectedTableSession = () => ({link:{groupId:'g2',missionId:'m'}});
      return true;
    };
    t.ctx._vttStartCombat();
    await t.choose('session');
    assert.equal(t.batches.length,0);
    assert.equal(t.stats.length,0);
    assert.equal(t.epochs.length,0);
    assert.match(t.notes.at(-1),/changé/);
  }
});

test('un échec du descriptif des stats ne défait pas une séance et un combat déjà enregistrés', async () => {
  const t = table();
  t.ctx.console = { warn() {} };
  t.ctx.registerStatsSession = async () => { throw new Error('statistiques indisponibles'); };
  t.ctx._vttStartCombat();
  await t.choose('session');
  assert.equal(t.VS.session.live,true);
  assert.equal(t.VS.session.combat.round,1);
  assert.deepEqual(t.epochs,[8]);
  assert.ok(t.notes.some(note => note.includes('statistiques')));
});

test('démarrer en plein combat conserve le round ; combat suivant direct et fin de séance protégée', async () => {
  const t = table({combat:true});
  t.ctx._vttSessionMenu();
  await t.choose('session');
  assert.equal(t.VS.session.combat.round,4);
  assert.equal(t.epochs.length,0);
  await t.ctx._vttToggleCombat();
  await t.ctx._vttStartCombat();
  assert.equal(t.VS.session.combat.round,1);
  assert.equal(t.stats.length,1);
  assert.equal(t.panel(),null);
  await t.ctx._vttSessionMenu();
  assert.deepEqual(t.confirm,['Terminer la séance ?']);
  assert.equal(t.VS.session.live,true);
});
