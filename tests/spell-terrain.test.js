import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  chooseRuneEffect, forgeSpell, groundSave, pathRunes, runeQuote, runeWeaveIssue,
} from '../assets/js/shared/rune-forge.js';
import { canManipulateCondition, domeStateText, runeConditionRank } from '../assets/js/shared/rune-states.js';
import { prepareRuneUpgrade } from '../assets/js/shared/rune-upgrade.js';
import { calcSpellDuration, calcSpellTargets, getProtectionModes } from '../assets/js/shared/spell-runes.js';
import { _zoneDims, _zoneCellCount, ZONE_SHAPES } from '../assets/js/shared/spell-zones.js';
import { forcedMoveDestination, rangeDestination } from '../assets/js/features/vtt/vtt-range-utils.js';
import { vttWallState } from '../assets/js/features/vtt/vtt-wall-utils.js';
import {
  terrainPlacementIssue, terrainCells, terrainScene, terrainBlocked, terrainDice, groundsAt, withTerrainConditions,
} from '../assets/js/features/vtt/vtt-terrain.js';

const make = (effect, extra = [], condition = 'slowed') =>
  forgeSpell({targetSelf:true, degats:'3d8', soin:'1d4', zoneW:32, zoneH:32, dureeBase:10, nbCibles:9},
    {effect,runes:[...pathRunes(effect),...extra],condition});

test('Amplification : la zone libre est volontaire et ses variantes restent des utilitaires', () => {
  assert.equal(chooseRuneEffect(['Amplification']),'area');
  assert.equal(chooseRuneEffect(['Amplification'],'heal'),'heal');
  assert.equal(chooseRuneEffect(['Amplification'],'terrain'),'terrain');
  for (const effect of ['terrain','wall','ground','dome']) {
    const s = make(effect,[],effect === 'dome' ? 'guided' : 'slowed');
    assert.equal(chooseRuneEffect(s.runeV2.runes,'terrain'),effect);
    assert.equal(chooseRuneEffect(['Amplification'],effect),'terrain');
    assert.equal(runeWeaveIssue(s),'');
    assert.deepEqual(s.types,['utilitaire']);
    assert.equal(s.targetSelf,false);
    assert.deepEqual(s.runes,['Amplification']);
    assert.deepEqual(getProtectionModes(s),[]);
    for (const field of ['degats','soin','zoneW','zoneH','dureeBase','nbCibles']) assert.equal(s[field],undefined);
    assert.equal(calcSpellDuration(s),2);
    assert.equal(calcSpellTargets(s),1);
    const long = make(effect,['Dispersion','Durée','Durée']);
    assert.equal(runeWeaveIssue(long),'');
    assert.equal(calcSpellTargets(long),2);
    assert.equal(calcSpellDuration(long),4);
    assert.equal(runeQuote(s,()=>2).base,2*s.runeV2.runes.length);
    assert.ok(runeQuote(long,()=>2).total > runeQuote(s,()=>2).total);
    assert.ok(runeWeaveIssue(make(effect,['Durée','Durée','Durée'])));
    for (const r of ['Puissance','Vitalité','Concentration']) assert.ok(runeWeaveIssue(make(effect,[r])));
  }
  assert.ok(runeWeaveIssue(make('wall',['Amplification','Amplification'])));
  assert.ok(runeWeaveIssue(make('ground',['Dispersion','Dispersion'])));
});

test('Conversion manuelle : une ancienne zone utilitaire ne devient ni soin ni attaque', () => {
  const s = {types:['utilitaire'],runes:['Amplification','Amplification','Durée'],zoneShape:'ring'};
  const {draft} = prepareRuneUpgrade(s);
  assert.equal(draft.runeV2.effect,'terrain');
  assert.equal(draft.zoneShape,'ring');
  assert.equal(calcSpellDuration(draft),3);
  assert.equal(s.runeV2,undefined);
});

test('Sol : seuls les malus continus et quittables sont permis ; le coût de l’état est respecté', () => {
  // Bibliothèque de l’aventure : l’éditeur reçoit le tarif et les effets du MJ.
  const slowState = {id:'slowed',defaultSaveStat:'force',effects:{movementBonus:-2}};
  const poisonState = {id:'intoxicated',defaultSaveStat:'constitution',effects:{attackBy:'dis'}};
  const stateCost = id => id === 'intoxicated' ? 2 : 1;
  for (const state of [slowState,poisonState]) assert.equal(canManipulateCondition(state,'ground'),true);
  assert.equal(canManipulateCondition({...slowState,spellUsage:{affliction:false}},'ground'),false);
  assert.equal(canManipulateCondition({effects:{movementBonus:2}},'ground'),false);
  for (const e of [{cantAct:true},{movementMod:0},{consumedByAttackAgainst:true},{tauntLock:true}]) {
    assert.equal(canManipulateCondition({effects:{attackBy:'dis',...e}},'ground'),false);
  }
  assert.ok(runeWeaveIssue(make('ground',[],'')));
  const slow = make('ground').runeV2;
  assert.deepEqual(groundSave(slow,slowState),{stat:'force',dc:11});
  assert.ok(runeWeaveIssue(make('ground',[],'intoxicated'),{stateCost}));
  const poison = make('ground',['Affliction'],'intoxicated');
  assert.deepEqual(runeConditionRank(slow,stateCost('intoxicated')),poison.runeV2.runes);
  assert.equal(runeWeaveIssue(poison,{stateCost}),'');
  assert.deepEqual(groundSave(poison.runeV2,poisonState),{stat:'constitution',dc:12});
  assert.equal(groundSave(make('ground',['Affliction','Affliction']).runeV2,slowState).dc,13);
});

const cell = 70;
const page = {id:'p',cols:16,rows:12};
const wall = {type:'spellzone',terrain:'wall',id:'w',pageId:'p',startRound:4,expiresAtRound:5,
  x:4.5*cell,y:3.5*cell,w:3*cell,h:cell,shape:'rect'};
const ground = {...wall,id:'g',terrain:'ground',condition:'slowed',dc:11};
const scene = (zones,turn=4) => terrainScene(zones,page.id,turn,cell);

test('Dôme : les pions sont autorisés, mais les murs, les poses doubles et les débordements restent interdits', () => {
  const dome = {...wall,terrain:'dome',condition:'swift'};
  const place = (zones,existing=[]) => terrainPlacementIssue('dome',zones,page,scene(existing),[{col:4,row:3}],cell);
  assert.equal(place([dome]),'');
  assert.equal(place([dome,{...dome,y:5.5*cell}]),'');
  assert.match(place([dome,dome]),/Sépare/);
  assert.match(place([dome],[wall]),/mur/);
  assert.match(place([{...dome,x:cell/2}]),/carte/);
});

test('Dôme : chevauchement, immunité, sortie et expiration ne modifient jamais la fiche', () => {
  const dome = {...wall,terrain:'dome',condition:'swift',label:'Bénédiction'};
  const other = {...dome,id:'b',expiresAtRound:6};
  const token = {id:'t',pageId:'p',col:2,row:3,conditions:[]};
  const show = (t,turn=4,affected=true) => withTerrainConditions(t,
    groundsAt(scene([dome,other],turn),t,{w:2,h:1}).map(zone=>({zone,lib:{id:zone.condition},affected})),turn);
  assert.equal(show(token,3),token);
  assert.equal(show(token,4,false),token);
  assert.equal(show(token).conditions.length,1);
  assert.equal(show(token).conditions[0].expiresAtRound,6);
  assert.equal(show({...token,col:1}).conditions.length,0);
  assert.equal(show(token,7),token);
  assert.deepEqual(token.conditions,[]);
  const direct = {...token,conditions:[{id:'swift',expiresAtRound:5,source:'Autre sort'}]};
  assert.equal(show(direct,5),direct);
  assert.equal(show(direct,6).conditions.at(-1).dome,true);
});

test('Dôme : les deux ordres, sans transformer un enchantement direct enregistré', () => {
  const keys = ['Enchantement','Amplification'];
  assert.equal(chooseRuneEffect(keys),'dome');
  assert.equal(chooseRuneEffect([...keys].reverse(),'area'),'dome');
  assert.equal(chooseRuneEffect(keys,'enchant'),'enchant');
  const dome = make('dome',[],'swift');
  assert.ok(runeWeaveIssue(make('dome',[],'')));
  assert.equal(runeWeaveIssue(dome,{stateCost:()=>1}),'');
  const ranked = runeConditionRank(dome.runeV2,2);
  assert.deepEqual(ranked,['Amplification','Enchantement','Enchantement']);
  const stronger = forgeSpell(dome,{...dome.runeV2,runes:ranked});
  assert.ok(runeWeaveIssue(dome,{stateCost:()=>2}));
  assert.ok(runeWeaveIssue(stronger,{stateCost:()=>1}));
  assert.equal(runeWeaveIssue(stronger,{stateCost:()=>2}),'');
  assert.deepEqual(runeConditionRank(stronger.runeV2,1),dome.runeV2.runes);
  assert.equal(runeQuote(dome,()=>5).total,12);
  assert.equal(runeQuote(forgeSpell({}, {effect:'enchant',runes:keys}),()=>5).total,10);
  assert.equal(domeStateText({effects:{movementBonus:2}}),'+2 déplacement');
  assert.equal(domeStateText({effects:{attackAgainstRanged:'dis'}}),'désavantage aux attaques à distance contre la cible');
});

test('Dôme : un effet bénéfique continu seulement, selon la bibliothèque du MJ', () => {
  const speed = {spellUsage:{affliction:false,enchantment:true},effects:{movementBonus:2}};
  assert.equal(canManipulateCondition(speed,'dome'),true);
  assert.equal(canManipulateCondition(speed,'ground'),false);
  assert.equal(canManipulateCondition({...speed,spellUsage:{enchantment:false}},'dome'),false);
  for (const e of [{attackBy:'adv'},{attackAgainstMelee:'dis'},{rangeBonus:1},{critRangeBonus:1},{dmgDealtBonus:'1d4'}]) {
    assert.ok(canManipulateCondition({effects:e},'dome'));
  }
  for (const e of [{breakOnHit:true},{breakOnAttack:true},{consumedByAttackAgainst:true},{consumedByElementHit:true},
    {movementMod:0},{cantCastSpells:true},{attackBy:'dis'},{breakConcentration:true},{cantAct:true}]) {
    assert.equal(canManipulateCondition({effects:{...speed.effects,...e}},'dome'),false);
  }
});

test('Terrain : chaque masque de la forge est le masque du VTT, y compris les rotations', () => {
  for (const shape of ZONE_SHAPES) for (let rank=1;rank<=4;rank++) {
    const d = _zoneDims(shape,rank);
    for (const dir of ['up','right','down','left']) {
      const rotate = ['right','left'].includes(dir);
      const testZone = {...wall,shape:d.shape,coneDir:dir,w:(rotate?d.h:d.w)*cell,h:(rotate?d.w:d.h)*cell};
      const cells = terrainCells(testZone,cell);
      assert.equal(cells.length,_zoneCellCount(d.shape,d.w,d.h));
      assert.equal(scene([testZone]).solid.size,cells.length);
    }
  }
  assert.deepEqual(terrainCells({...wall,w:Infinity},cell),[]);
  assert.equal(scene([{...wall,terrain:'terrain'}]).solid.size,0);
  assert.equal(scene([{...wall,pageId:'q'}]).solid.size,0);
});

test('Mur : pas de pose sur un pion ou hors grille ; les cases creuses restent libres', () => {
  const valid = (zones,tokens=[],existing=null) => terrainPlacementIssue('wall',zones,page,existing,tokens,cell);
  assert.equal(valid([wall]),'');
  assert.ok(valid([wall,wall]));
  assert.ok(valid([wall],[],scene([wall])));
  assert.ok(valid([{...wall,x:cell/2}]));
  assert.ok(valid([wall],[{col:2,row:2,w:2,h:2}]));
  const ring = {...wall,shape:'ring',w:5*cell,h:5*cell};
  assert.equal(valid([ring],[{col:4,row:3,w:1,h:1}]),'');
  assert.equal(terrainBlocked(scene([ring]),4,3),false);
  assert.equal(terrainBlocked(scene([ring]),4,3,{w:3,h:1}),true);
});

test('Mur : vue, déplacement direct, détour et poussée respectent le même obstacle pendant deux tours', () => {
  const token = {col:4,row:1};
  for (const turn of [3,4,5,6]) {
    const active = turn===4 || turn===5;
    const {walls} = scene([wall],turn);
    assert.equal(walls.length,active ? 8 : 0);
    assert.ok(walls.every(w=>vttWallState(w).blocksVision));
    const args = {...page,token,walls,remaining:12};
    assert.equal(rangeDestination(args,4,4).kind,active ? 'blocked' : 'move');
    assert.equal(rangeDestination({...args,mode:'path'},4,4).cost,active ? 7 : 3);
    const forced = forcedMoveDestination({...args,source:{col:4,row:0},target:token,distance:3,mode:'push'});
    assert.equal(forced.row,active ? 2 : 4);
  }
});

test('Sol : un seul jet par pion, état et tour, même avec plusieurs cases et zones identiques', () => {
  const other = {...ground,id:'h',condition:'intoxicated'};
  const strong = {...ground,id:'s',dc:13};
  const here = scene([ground,strong,other]);
  const t = {id:'t',pageId:'p',col:2,row:2};
  const dims = {w:3,h:2};
  assert.deepEqual(groundsAt(here,t,dims),[strong,other]);
  assert.deepEqual(groundsAt(here,{...t,pageId:'q'},dims),[]);
  assert.deepEqual(groundsAt(here,{...t,col:6},dims),[]);
  assert.deepEqual(groundsAt(scene([ground],6),t,dims),[]);
  const dice = terrainDice(here,t.id,ground.condition);
  assert.deepEqual(dice,terrainDice(scene([strong]),t.id,ground.condition));
  assert.ok(dice.every(n=>n>=1 && n<=20 && Number.isInteger(n)));
  assert.notDeepEqual(dice,terrainDice(scene([ground],5),t.id,ground.condition));
  assert.notDeepEqual(dice,terrainDice(here,t.id,other.condition));
});
