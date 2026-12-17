import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import {
  tokenCaptionSlots,
  tokenTipPosition,
  tokenActiveEffects, roundEffects,
  tokenEffectRail,
  tokenDeltaMeta,
  tokenDeltaPlacement,
  tokenVitalDelta,
  tokenDetailLevel,
  tokenEffectsSignature,
  tokenHealthMeta,
  tokenVisibleHealthMeta,
  tokenFootprintMeta,
  tokenFootprintIntersectsZone,
  tokenMovementMeta,
  tokenEffectTint,
  tokenNameParts,
  tokenOrdinal,
  sceneRoster, sceneTokenSearch, creatureLineup,
  tokenPlateFit,
  tokenRelationTone,
  tokenHiddenHealthRatio,
  tokenResourceArcs,
  normalizeTokenTurnOrder, ribbonLayout, turnParticipants, turnCursor, moveInTurnOrder,
} from '../assets/js/features/vtt/vtt-token-visual.js';
import { characterPortraitSrc } from '../assets/js/shared/portraits.js';

const vttSource = readFileSync(new URL('../assets/js/features/vtt/vtt.js', import.meta.url), 'utf8');
const renderSource = readFileSync(new URL('../assets/js/features/vtt/vtt-render.js', import.meta.url), 'utf8');
const effectiveSource = readFileSync(new URL('../assets/js/features/vtt/vtt-effective.js', import.meta.url), 'utf8');
const vttCss = readFileSync(new URL('../assets/css/vtt.css', import.meta.url), 'utf8');

test('les doublons conservent leur base, leur premier mot et leur ordinal', () => {
  assert.deepEqual(tokenNameParts('Gobelin archer 3'), {
    full:'Gobelin archer 3', base:'Gobelin archer', first:'Gobelin', ordinal:3,
  });
  assert.deepEqual(tokenNameParts("Aelys Vent-d'Or"), {
    full:"Aelys Vent-d'Or", base:"Aelys Vent-d'Or", first:'Aelys', ordinal:null,
  });
  assert.equal(tokenOrdinal('Gobelin', ['Gobelin 2']), 1);
  assert.equal(tokenOrdinal('Gobelin', ['Gobelin archer']), null);
  assert.equal(tokenOrdinal('Gobelin 3', ['Gobelin']), 3);
});

test('la plaque replie le nom puis la valeur sans jamais dépasser sa case', () => {
  const measure = text => String(text || '').length * 5;
  const common = { names:['Gobelin archer', 'Gobelin'], value:'Critique', maxWidth:100, left:8, right:8, gap:4, measure };
  const full = tokenPlateFit({ ...common, maxWidth:130 });
  const first = tokenPlateFit(common);
  const droppedFull = tokenPlateFit({ ...common, maxWidth:86, dropValue:true });
  const truncated = tokenPlateFit({ ...common, maxWidth:43 });
  assert.equal(full.name, 'Gobelin archer');
  assert.equal(full.value, 'Critique');
  assert.equal(first.name, 'Gobelin');
  assert.equal(first.value, 'Critique');
  assert.equal(droppedFull.name, 'Gobelin archer');
  assert.equal(droppedFull.value, '');
  assert.equal(droppedFull.dropped, true);
  assert.match(truncated.name, /…$/);
  [full, first, droppedFull, truncated].forEach(result => assert.ok(result.width <= (result === full ? 130 : result === droppedFull ? 86 : result === truncated ? 43 : 100)));
});

test('la teinte d’effet reste sombre même à partir d’un rouge vif', () => {
  const tint = tokenEffectTint('#dc2626');
  const rgb = tint.slice(1).match(/../g).map(value => parseInt(value, 16) / 255);
  const linear = rgb.map(value => value <= .04045 ? value / 12.92 : ((value + .055) / 1.055) ** 2.4);
  const luminance = .2126 * linear[0] + .7152 * linear[1] + .0722 * linear[2];
  assert.ok(luminance < .08, `${tint} doit rester sombre`);
});

test('le bouclier porte la CA ajustée et ne confond plus un malus avec le compteur de durée', () => {
  assert.match(renderSource, /text:ld\.caBadge/);
  assert.match(renderSource, /text:caChange\(ld\.caAdjustment\)/);
  assert.match(renderSource, /effect\.key !== 'ca'/);
  assert.doesNotMatch(renderSource, /ca-buff-turns/);
  assert.match(renderSource, /tokenEffectTint\(fx\.color\)/);
});

test('les noms se partagent les cases vides et ne masquent ni un voisin ni la rangée suivante', () => {
  const slots = tokenCaptionSlots([
    {id:'a',col:0,row:1}, {id:'b',col:2,row:1}, {id:'c',col:3,row:1},
    {id:'d',col:0,row:2}, {id:'large',col:5,row:0,w:2,h:2},
  ]);
  assert.equal(slots.get('a').below,false);
  assert.equal(slots.get('b').below,true);
  assert.equal(slots.get('a').right,.5);
  assert.equal(slots.get('b').left,.5);
  assert.equal(slots.get('b').right,0);
  assert.equal(slots.get('c').left,0);
  assert.equal(slots.get('c').right,.5);
  assert.equal(slots.get('large').left,.5);
  assert.equal(slots.get('large').right,1);
});

test('la pile ne dessine que le nom du pion au premier plan, même après une permutation', () => {
  assert.match(vttSource,/layerIndex = g\.getParent\(\)[^\n]*g\.zIndex\(\)[\s\S]*?shape\.zIndex\(layerIndex\)/,
    'la reconstruction pour un effet conserve la place du pion dans la pile');
  const stack = [{id:'a',col:3,row:7}, {id:'b',col:3,row:7}];
  for (const order of [stack,stack.slice().reverse()]) {
    const slots = tokenCaptionSlots(order);
    assert.equal(slots.get(order[0].id).count,2);
    assert.equal(slots.get(order[0].id).top,false);
    assert.equal(slots.get(order[1].id).top,true);
  }
  assert.match(renderSource, /measureText\(value\)\.width \+ \.75/);
  assert.match(renderSource, /tokenPlateFit\(\{/);
  assert.doesNotMatch(renderSource, /token-footprint-size/);
  assert.doesNotMatch(renderSource, /plate\.add\(new K\.Circle/);
});

test('un pion couvert par la seconde case d’une grande créature ne laisse pas dépasser sa légende', () => {
  const small = { id:'s', col:4, row:8 };
  const large = { id:'l', col:3, row:7, w:2, h:2 };
  assert.equal(tokenCaptionSlots([small,large]).get('s').top,false);
  assert.equal(tokenCaptionSlots([large,small]).get('s').top,true);
  assert.equal(tokenCaptionSlots([small,{...large,col:2}]).get('s').top,true);
});

test('les pairs d’un doublon sont repatchés à son ajout ou à sa suppression', () => {
  assert.match(vttSource, /const ordinalPeerKeys = new Set\(\)/);
  assert.match(vttSource, /ch\.type==='added' \|\| ch\.type==='removed'/);
  assert.match(vttSource, /ordinalPeerKeys\.has\(_tokenOrdinalKey\(entry\.data\)\)/);
  assert.match(vttSource, /ordinalMismatch/);
});

test('la plaque est reconstruite quand une réserve structurelle change', () => {
  assert.match(renderSource, /setAttr\('movementMaximumSnapshot', movementMaximum\)/);
  assert.match(renderSource, /canMoveInCombat && Number\.isFinite\(Number\(ld\.displayMovement\)\)/);
  assert.match(vttSource, /_buildTokenVisual\(terrainToken\(t\), ld, CONDITION_BY_ID, _tokenPeerNames\(t\), _canControlToken\(t\)\)/);
  assert.match(vttSource, /const downMismatch=/);
  assert.match(vttSource, /const hpMaxMismatch=/);
  assert.match(vttSource, /const movementMaximumMismatch=/);
  assert.match(vttSource, /downMismatch \|\| hpMaxMismatch \|\| movementMaximumMismatch/);
});

test('le portrait actif de la fiche remplace immédiatement les anciennes images VTT', () => {
  assert.equal(characterPortraitSrc({ photo:'nouveau', photoURL:'ancien', avatar:'avatar' }), 'nouveau');
  assert.equal(characterPortraitSrc({ photoURL:'ancien', avatar:'avatar' }), 'ancien');
  assert.match(effectiveSource, /characterPortraitSrc\(c\) \|\| t\.imageUrl/);
  assert.match(vttSource, /const changed = _changedEntityIds\(prev, next\)[\s\S]*?_patchShape\(id\)/);
  assert.match(vttSource, /if \(changed\.size\) \{[\s\S]*?_renderCombatTrackerSoon\(\)[\s\S]*?_renderPresenceCol\(\)/);
});

test('l’empreinte tactique distingue un portrait rond d’un token 3×3', () => {
  assert.deepEqual(tokenFootprintMeta(3, 3), {
    width: 3, height: 3, isLarge: true, label: '3×3',
  });
  assert.equal(tokenFootprintMeta(1, 1).isLarge, false);
  assert.deepEqual(tokenFootprintMeta(99, 0), {
    width: 5, height: 1, isLarge: true, label: '5×1',
  });
});

test('la santé d’un token distingue état inconnu, blessure et mise à terre', () => {
  assert.equal(tokenHealthMeta(null, null).tone, 'unknown');
  assert.equal(tokenHealthMeta(80, 100).tone, 'healthy');
  assert.equal(tokenHealthMeta(50, 100).tone, 'wounded');
  assert.equal(tokenHealthMeta(20, 100).tone, 'critical');
  assert.deepEqual(
    { label: tokenHealthMeta(0, 100).label, down: tokenHealthMeta(0, 100).isDown },
    { label: 'À terre', down: true },
  );
});

test('une estimation joueur à zéro ne tue jamais une créature encore vivante', () => {
  const wrongEstimate=tokenVisibleHealthMeta(0,20,{hidden:true,actualDown:false});
  assert.equal(wrongEstimate.current,0);
  assert.equal(wrongEstimate.isDown,false);
  assert.equal(wrongEstimate.label,'Critique');
  assert.equal(tokenVisibleHealthMeta(8,20,{hidden:true,actualDown:true}).isDown,true);
  assert.equal(tokenVisibleHealthMeta(0,20,{hidden:false,actualDown:false}).isDown,true);
});

test('le rail fusionne états et effets actifs avec leur durée restante', () => {
  const token = {
    conditions: [
      { id: 'ralenti', expiresAtRound: 4 },
      { id: 'expire', expiresAtRound: 2 },
    ],
    buffs: [{ type: 'regen', sortLabel: 'Sève vitale', expiresAtRound: 5 }],
  };
  const effects = tokenActiveEffects(token, {
    ralenti: { icon: '🐌', color: '#38bdf8', label: 'Ralenti' },
    expire: { icon: '×', label: 'Expiré' },
  }, 3);

  assert.deepEqual(effects.map(effect => effect.label), ['Ralenti', 'Régénération']);
  assert.deepEqual(effects.map(effect => effect.turnsLeft), [2, 3]);
  assert.match(tokenEffectsSignature(effects), /condition:ralenti/);
  assert.match(tokenEffectsSignature(effects), /buff:regen/);
  assert.deepEqual(effects.map(effect => effect.tone), ['negative', 'positive']);
});

test('le niveau de détail suit le zoom sans masquer les ressources graphiques', () => {
  assert.equal(tokenDetailLevel(0.45), 'compact');
  assert.equal(tokenDetailLevel(0.7), 'standard');
  assert.equal(tokenDetailLevel(0.85), 'detailed');
  assert.equal(tokenDetailLevel(1), 'detailed');
});

test('les effets restent dans leur empreinte et laissent sa place au bouclier, même en 2 × 2', () => {
  for (const width of [1,2,3,4,5]) for (const height of [1,2,3,4,5]) {
    const scale = Math.min(1.6,width,height);
    for (const detailed of [true,false]) {
      const slots = detailed ? (scale > 1 ? 5 : 3) : 2;
      for (let count = 1; count <= slots; count++) {
        const {start,step,side} = tokenEffectRail(70*width,scale,count,detailed);
        assert.ok(side >= 12);
        assert.ok(start - 1 >= -35*width);
        const shieldX = 35*width - 1 - 21*scale*(detailed ? .87/.82 : 1.15);
        assert.ok(start + count*step < shieldX - 1);
      }
    }
  }
});

test('les PV ennemis masqués utilisent des paliers sans révéler leur valeur exacte', () => {
  assert.equal(tokenHiddenHealthRatio('critical'), 0.18);
  assert.equal(tokenHiddenHealthRatio('wounded'), 0.42);
  assert.equal(tokenHiddenHealthRatio('hurt'), 0.66);
  assert.equal(tokenHiddenHealthRatio('healthy'), 1);
  assert.equal(tokenHiddenHealthRatio('down'), 0);
  assert.equal(tokenHiddenHealthRatio('inconnu'), 0.5);
});

test('les arcs PV et PM suivent la géométrie du médaillon et se remplissent depuis le bas', () => {
  assert.deepEqual(tokenResourceArcs({ hpRatio:0.5 }), {
    hpTrack:{ start:198, span:324 }, hpFill:{ start:198, span:162 }, pmTrack:null, pmFill:null,
  });
  assert.deepEqual(tokenResourceArcs({ hasMana:true, hpRatio:0.5, pmRatio:0.4 }), {
    hpTrack:{ start:198, span:155 }, hpFill:{ start:198, span:77.5 },
    pmTrack:{ start:7, span:155 }, pmFill:{ start:100, span:62 },
  });
  assert.equal(tokenResourceArcs({ hpRatio:1, down:true }).hpFill.span, 0);
});

test('l’infobulle dégage la plaque et change de côté près de chaque bord', () => {
  const view = { left:0, top:0, right:900, bottom:600 };
  const rect = { left:220, top:170, right:380, bottom:230 };
  assert.deepEqual(tokenTipPosition(view,rect,258,180), {left:390,top:110});
  assert.deepEqual(tokenTipPosition(view,{...rect,left:720,right:890},258,180), {left:452,top:110});
  const compact = { ...view, right:400 };
  assert.deepEqual(tokenTipPosition(compact,rect,258,180), {left:142,top:240});
  assert.deepEqual(tokenTipPosition(compact,{...rect,top:350,bottom:430},258,180), {left:142,top:160});
});

test('le survol d’un token affiche une infobulle détaillée et réactive', () => {
  assert.match(vttSource, /className='vtt-token-tooltip'/);
  assert.match(vttSource, /tokenFootprintMeta[^\n]*from '\.\/vtt-token-visual\.js'/);
  assert.match(vttSource, /g\.on\('mouseenter pointerenter',e=>_showTokenTooltip/);
  assert.match(vttSource, /_refreshTokenTooltipIfOpen\(id\)/);
  assert.match(vttCss, /\.vtt-token-tooltip\s*\{/);
  assert.match(vttCss, /\.vtt-token-tip-meter\s*\{/);
  assert.match(vttCss, /@media \(any-hover: none\) and \(any-pointer: coarse\)/);
});

test('une attaque joueur patche immédiatement son estimation avant Firestore', () => {
  assert.match(vttSource, /_patchEnemyHpEstimateOptimistically\(curTgtData,newEst,estimateMax\)/);
  const attackPatch=vttSource.match(/const previousEstimate=_patchEnemyHpEstimateOptimistically[\s\S]*?targetWrite = writeImpact/)?.[0]||'';
  assert.ok(attackPatch.indexOf('_patchEnemyHpEstimateOptimistically') < attackPatch.indexOf('_patchHpOptimistically'));
  assert.ok(attackPatch.indexOf('_patchHpOptimistically') < attackPatch.indexOf('targetWrite = writeImpact'));
  assert.doesNotMatch(attackPatch.slice(0, attackPatch.indexOf('_patchHpOptimistically')), /\b(?:updateDoc|writeImpact)\(/);
  assert.match(vttSource, /hiddenHealth&&!health\.known\?tokenHiddenHealthRatio/);
});

test('le flash de dégâts ne bloque jamais l’application des ressources', () => {
  const deltaSource = readFileSync(new URL('../assets/js/features/vtt/vtt-token-deltas.js', import.meta.url), 'utf8');
  assert.match(vttSource, /showTokenDelta as _showTokenDelta/);
  assert.doesNotMatch(deltaSource, /flash\.stop\(/);
  assert.match(deltaSource, /flash\.to\(\{opacity:0,duration:\.45/);
});

test('la mini-fiche patche PV et PM avant l’acquittement Firestore', () => {
  const hpSetter=vttSource.match(/async function _vttMsSetHp[\s\S]*?\n\}/)?.[0]||'';
  const pmSetter=vttSource.match(/async function _vttMsSetPm[\s\S]*?\n\}/)?.[0]||'';
  assert.ok(hpSetter.indexOf('c.hp = val') < hpSetter.indexOf('await updateDoc'));
  assert.ok(pmSetter.indexOf('Object.assign(c, _charPmPatch(val))') < pmSetter.indexOf('await updateDoc'));
  assert.match(hpSetter, /_patchEntityTokenShapes\('characterId', charId\)/);
  assert.match(pmSetter, /_patchEntityTokenShapes\('characterId', charId\)/);
});

test('le ciblage distingue allié, adversaire et action amicale', () => {
  const player = { type: 'player' };
  assert.equal(tokenRelationTone(player, { type: 'npc' }), 'friendly');
  assert.equal(tokenRelationTone(player, { type: 'enemy' }), 'hostile');
  assert.equal(tokenRelationTone(player, { type: 'enemy' }, true), 'friendly');
});

test('rencontre : ordre naturel malgré les PV, les réserves et les autres scènes', () => {
  const tokens = ['Garde 10','Garde','Garde 2'].map((name,i)=>({name,id:'m'+i,pageId:'a',beastId:'b',hp:i*9}));
  const extras = [{id:'x',pageId:'a',name:'Garde 5'}, {...tokens[0],id:'y',pageId:'b'}, {...tokens[0],id:'z',pageId:null}];
  const all = [...tokens,...extras];
  assert.deepEqual(sceneRoster(all,'a').map(t=>t.ordinal),[1,2,5,10]);
  assert.deepEqual(sceneRoster(all,null),[]);
  tokens[0].hp=50;
  assert.deepEqual(creatureLineup(all,tokens[0]).map(t=>t.token.id),['m1','m2','m0']);
  assert.deepEqual(creatureLineup(all,extras[0]),[]);
});

test('recherche sur la scène : nom partiel, accents, numéro exact et propriétaire', () => {
  const match = sceneTokenSearch('gardienne 2');
  assert.equal(match('Gardienne du sanctuaire 2',2),true);
  assert.equal(match('Gardienne du sanctuaire 12',12),false);
  assert.equal(sceneTokenSearch('#2')('Gardienne du sanctuaire',2),true);
  assert.equal(sceneTokenSearch('#2')('Sentinelle 23',23),false);
  assert.equal(sceneTokenSearch('lea willow')('Willow · Léa'),true);
  assert.equal(sceneTokenSearch('')('Loup',3),true);
});

test('rattraper les PV à l’arrivée sur la scène ne joue ni dégâts ni soin', () => {
  assert.equal(tokenVitalDelta(null,30,null,30),0);
  assert.equal(tokenVitalDelta(20,30,20,30),0);
  assert.equal(tokenVitalDelta(40,30,40,40,true),0);
  assert.equal(tokenVitalDelta(30,40,40,40,true),0);
  assert.equal(tokenVitalDelta(30,20,40,40),-10);
  assert.equal(tokenVitalDelta(10,20,30,30),10);
  assert.equal(tokenVitalDelta(10,0,30,30),-10);
  assert.equal(tokenVitalDelta(0,8,30,30),8);
});

test('les variations de ressources produisent un libellé court et cohérent', () => {
  assert.deepEqual(
    { label:tokenDeltaMeta(-12, 'hp').label, color:tokenDeltaMeta(-12, 'hp').color },
    { label:'−12 PV', color:'#fb7185' },
  );
  assert.equal(tokenDeltaMeta(3, 'pm').label, '+3 PM');
  assert.equal(tokenDeltaMeta(0, 'hp'), null);
});

test('PV et PM restent associés au bon pion au milieu d’un groupe et sur le bord de la scène', () => {
  const prop = {x:130,y:125,radius:20,width:46,height:38,viewport:{width:310,height:260}};
  const right = {left:160,top:98,right:190,bottom:141};
  const left = {left:68,top:100,right:103,bottom:148};
  const top = {left:61,top:86,right:177,bottom:102};
  const bottom = {left:105,top:152,right:150,bottom:186};
  const pos = (blocked, opts) => tokenDeltaPlacement({...prop,blocked,...opts});
  assert.equal(pos([]).side,'right');
  assert.equal(pos([right]).side,'left');
  assert.equal(pos([right,left]).side,'top');
  assert.equal(pos([right,left,top]).side,'bottom');
  assert.deepEqual(pos([right,left,top,bottom]), {left:107,top:106,side:'center'});
  assert.equal(pos([],{x:293}).side,'left');
  assert.equal(pos([],{x:-25}), null);
  const corner = pos([],{x:5,y:2});
  assert.ok(corner.left >= 4 && corner.top >= 4);
});

test('une AoE utilise toute l’empreinte des tokens, y compris sur ses bords', () => {
  const zone = { x:2.5, y:2.5, width:3, height:3, shape:'rect', cellSize:1 };
  assert.equal(tokenFootprintIntersectsZone({ col:1, row:1, width:1, height:1 }, zone), true);
  assert.equal(tokenFootprintIntersectsZone({ col:3, row:2, width:2, height:2 }, zone), true);
  assert.equal(tokenFootprintIntersectsZone({ col:0, row:2, width:1, height:1 }, zone), false);
  assert.equal(tokenFootprintIntersectsZone({ col:5, row:2, width:1, height:1 }, zone), false);
});

test('une AoE 3×3 détecte bien neuf tokens occupant ses neuf cases', () => {
  const zone = { x:1.5, y:1.5, width:3, height:3, shape:'rect', cellSize:1 };
  const targets = Array.from({ length:9 }, (_, index) => ({
    col:index % 3, row:Math.floor(index / 3), width:1, height:1,
  }));
  assert.equal(targets.filter(token => tokenFootprintIntersectsZone(token, zone)).length, 9);
});

test('le mouvement restant tient compte de la course et ne devient jamais négatif', () => {
  assert.deepEqual(tokenMovementMeta(6, 6, 8), { maximum:12, used:8, remaining:4, exhausted:false });
  assert.deepEqual(tokenMovementMeta(6, 0, 9), { maximum:6, used:9, remaining:0, exhausted:true });
});

test('l’ordre de passage reste stable, élimine les doublons et ajoute les nouveaux tokens', () => {
  const tokens=[
    {id:'enemy',type:'enemy',name:'Ogre'},
    {id:'alice',type:'player',name:'Alice'},
    {id:'bob',type:'player',name:'Bob'},
  ];
  assert.deepEqual(normalizeTokenTurnOrder(['bob','missing','bob'],tokens), ['bob','alice','enemy']);
  assert.deepEqual(normalizeTokenTurnOrder([],tokens), ['alice','bob','enemy']);
  const copies = [10, 2, 1].map(n => ({id:'g'+n, type:'enemy', name:'Garde '+n}));
  assert.deepEqual(normalizeTokenTurnOrder([], copies), ['g1','g2','g10']);
  assert.deepEqual(normalizeTokenTurnOrder(['g10'], copies), ['g10','g1','g2']);
});

test('ruban : les places affichées tiennent entières en petit écran et sur grande table', () => {
  for (const width of [72,120,190,251,252,385,800,1020,1500]) {
    for (const count of [1,3,7,20,50]) {
      const {slot,visible,arrows} = ribbonLayout(width,count);
      assert.ok(visible <= count && visible >= 1);
      assert.ok(slot >= 62 && slot <= 156);
      assert.ok((slot+4)*visible-4 + (arrows ? 60 : 0) <= width);
    }
  }
  assert.equal(ribbonLayout(1020,5).compact,false);
  assert.equal(ribbonLayout(1020,20).arrows,true);
});

test('un même ordre côté MJ et joueur sans divulguer les participants masqués', () => {
  const roster = [
    {id:'pj', type:'player', pageId:'p'}, {id:'ennemi', type:'enemy', pageId:'p'},
    {id:'pnj', type:'npc', pageId:'p'}, {id:'secret',type:'npc', pageId:'p', visible:false},
    {id:'réserve',type:'player'}, {id:'autre',type:'npc',pageId:'q'}, {id:'décor',type:'objet',pageId:'p'},
  ].map(data => ({data}));
  const order = ['secret','pnj','ennemi','pj'];
  assert.deepEqual(normalizeTokenTurnOrder(order,turnParticipants(roster,'p',false)),['pnj','pj']);
  assert.deepEqual(normalizeTokenTurnOrder(order,turnParticipants(roster,'p',true)),order);
  assert.deepEqual(turnParticipants(roster,null,true),[]);
  roster[2].shape = { visible:() => false };
  assert.deepEqual(turnParticipants(roster,'p',false).map(t=>t.id),['pj']);
  assert.deepEqual(normalizeTokenTurnOrder(order,turnParticipants(roster,'p',true)),order);
  roster[2].shape = null;
  assert.deepEqual(turnParticipants(roster,'p',false).map(t=>t.id),['pj']);
  roster[2].shape = { visible:() => true };
  assert.deepEqual(normalizeTokenTurnOrder(order,turnParticipants(roster,'p',false)),['pnj','pj']);
});

test('déplacer un tour au-delà de son camp, sans doublon et sans saut en bout de liste', () => {
  const order = ['pj','pnj','ennemi'];
  assert.deepEqual(moveInTurnOrder(order,'ennemi',-2), ['ennemi','pj','pnj']);
  assert.deepEqual(moveInTurnOrder(order,'pj',9), ['pnj','ennemi','pj']);
  assert.equal(moveInTurnOrder(order,'absent',1),order);
  assert.equal(moveInTurnOrder(order,'pj',-1),order);
  assert.deepEqual(turnCursor(order,null),{pos:-1,last:false,next:'pj'});
  assert.deepEqual(turnCursor(order,'pnj'),{pos:1,last:false,next:'ennemi'});
  assert.deepEqual(turnCursor(order,'ennemi'),{pos:2,last:true,next:'pj'});
  assert.equal(turnCursor([],null).next,null);
});

test('l’aperçu du prochain round n’ajoute pas de dégâts arrivés à échéance et ne tire pas la recharge', () => {
  const pion = {
    conditions:[{id:'prone',expiresAtRound:5},{id:'calme'}, {id:'ancienne', expiresAtRound:2}],
    buffs:[{type:'dot',formula:'1d4',expiresAtRound:4}, {type:'regen',formula:'2d6',expiresAtRound:5}],
    summonExpiresAtRound:7, beastRecharge:{ naturelle_feu:true },
  };
  const initial = structuredClone(pion);
  const armes = [{id:'feu',nom:'Souffle',usage:{k:'recharge',v:5}}];
  const rows = roundEffects(pion, {prone:{label:'À terre'}}, 4, armes);
  assert.deepEqual(rows.filter(e=>e.due).map(e=>[e.label,e.next]),[
    ['Dégâts par tour','Expire'],['Régénération','Soin 2d6'],['Souffle','Recharge · d6 ≥ 5'],
  ]);
  assert.equal(rows.find(e=>e.label==='À terre').turnsLeft,2);
  assert.equal(rows.find(e=>e.label==='calme').turnsLeft,null);
  assert.equal(rows.find(e=>e.label==='ancienne'),undefined);
  assert.deepEqual(roundEffects(pion, {}, 7, armes).filter(e=>e.due).map(e=>e.label),['Invocation']);
  assert.deepEqual(pion,initial);
});
