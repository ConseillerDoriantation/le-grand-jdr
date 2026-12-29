import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sameCharacterData } from '../assets/js/features/vtt/vtt-scene-state.js';
import assert from 'node:assert/strict';
import { sceneAtmosphere, sceneWeather, sceneMixer } from '../assets/js/features/vtt/vtt-atmosphere.js';

const session = {weather:'rain',weatherLevel:3};
const general = Object.freeze({ambienceSoundId:'foret',currentSoundId:'musique',oneShot:{id:'cloche'},seekVersion:8});
const crypt = {atmosphere:{weather:'clear',ambienceSoundId:null}};
const hills = {atmosphere:{weather:'wind',weatherLevel:1,ambienceSoundId:'air'}};

test('seule l’ambiance change à la traversée ; son ponctuel et playlist restent communs', () => {
  assert.deepEqual(sceneMixer(hills,general),{...general,sceneAmbience:true,ambienceSoundId:'air'});
  assert.equal(sceneMixer(crypt,general).ambienceSoundId,null);
  assert.equal(sceneMixer({atmosphere:{weather:'fog'}},general),general);
  assert.equal(sceneMixer(null,general),general);
  assert.equal(general.ambienceSoundId,'foret');
});

test('les scènes sans réglage héritent ; une éclaircie explicite remplace la météo générale', () => {
  assert.deepEqual(sceneWeather(crypt,session),{id:'clear',level:2,local:true});
  assert.deepEqual(sceneWeather(hills,session),{id:'wind',level:1,local:true});
  assert.deepEqual(sceneWeather({},session),{id:'rain',level:3,local:false});
  assert.deepEqual(sceneAtmosphere({weather:'fog',weatherLevel:9,ambienceSoundId:'a/b',title:'Titre privé'}),{weather:'fog',weatherLevel:2});
  assert.deepEqual(sceneAtmosphere({weather:'?',ambienceSoundId:undefined}),{});
});

test('le MJ modifie seulement l’ambiance, et ne remplace ni une carte supprimée ni les réglages d’un autre MJ', async () => {
  const read = path => readFileSync(new URL('../assets/js/'+path,import.meta.url),'utf8');
  const data = read('data/firestore.js');
  const source = read('features/vtt/vtt-scene-atmosphere.js');
  const shown = {...hills,id:'d',sceneVersion:{instance:'copie'}};
  let stored = {...shown,mapUrl:'carte',challenge:{id:'actif'}};
  const calls = [];
  const tx = {
    get:async () => ({exists:() => !!stored,data:() => stored}),
    set:(ref,value) => { calls.push(['set',ref,value]); stored = value; },
    update:(ref,value) => { calls.push(['update',ref,value]); stored = {...stored,...value}; },
  };
  const ctx = {
    db:{}, STATE:{currentPage:'vtt',user:{uid:'gm'},isAdmin:true}, aid:() => 'a', VS:{pages:{d:shown}},
    sameCharacterData, sceneAtmosphere, showNotif:() => {}, doc:(_,col,id) => col+'/'+id,
    _colPath:col => col, _trackWrite:(_,fn) => fn(), runTransaction:(_,fn) => fn(tx),
    _cachePatchUpdate:() => calls.push('cache partiel'), _cachePatchReplace:() => calls.push('cache complet'),
    _handleFirestoreError:e => { throw e; },
  };
  runInNewContext(data.slice(data.indexOf('async function mutateInCol('),data.indexOf('export async function claimDocumentLease(')),ctx);
  runInNewContext(source.slice(source.indexOf('async function saveAtmosphere(')),ctx);
  assert.equal(await ctx.saveAtmosphere(shown,{weather:'wind'}),true);
  assert.equal(calls.length,0);
  assert.equal(await ctx.saveAtmosphere(shown,{ambienceSoundId:null}),true);
  assert.deepEqual(structuredClone(calls),[['update','vttPages/d',{atmosphere:{...hills.atmosphere,ambienceSoundId:null}}],'cache partiel']);
  assert.equal(stored.challenge.id,'actif');
  assert.equal(await ctx.saveAtmosphere(shown,{weather:'rain'}),false);
  stored = null;
  assert.equal(await ctx.saveAtmosphere(shown,{weather:'fog'}),false);
  assert.equal(calls.length,2);
  await ctx.mutateInCol('ailleurs','id',() => ({valeur:1}));
  assert.deepEqual(calls.slice(2),[['set','ailleurs/id',{valeur:1}],'cache complet']);
});
