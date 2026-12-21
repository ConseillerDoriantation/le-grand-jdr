import test from 'node:test';
import assert from 'node:assert/strict';
import { actionReach, actionPosition, actionFrame, actionFlank, actionGlyph, actionRange, actionFilters, actionKindFilters, matchesAction } from '../assets/js/features/vtt/vtt-action-picker.js';
import { actionKind } from '../assets/js/features/vtt/vtt-turn-flags.js';

test('la palette suit la cible sans recouvrir un des deux pions ni les outils', () => {
  const panel = (actor, target) => actionPosition(900, 650, 310, 340, [actor,target]);
  const caster = { x:120, y:410, radius:25 };
  const target = { x:735, y:550, radius:25 };
  const right = panel(caster, target);
  assert.ok(right.x > caster.x + caster.radius);
  assert.ok(right.x + 310 < target.x - target.radius);
  assert.ok(right.y <= target.y && right.y + 340 >= target.y);
  const left = panel(target, caster);
  assert.ok(left.x > caster.x + caster.radius && left.x < caster.x + 70);
  assert.ok(left.x + 310 <= 900 - 60);
  const middle = panel({x:396,y:270,radius:20}, {x:445,y:270,radius:20});
  assert.ok(middle.y > 290 || middle.x > 465 || middle.x + 310 < 376);
});

test('la palette du pupitre part du bouton, pas du bord droit d’un grand écran', () => {
  const near = actionPosition(2144, 750, 320, 340, [], 1150);
  assert.deepEqual(near, {x:990, y:402});
  const phone = actionPosition(310, 240, 242, 210, [null,{x:280,y:215,radius:35}]);
  assert.equal(phone.x,8);
  assert.ok(phone.y >= 8 && phone.y + 210 <= 232);
});

test('menu près de la cible : garder les deux pions visibles avec le chat et sur téléphone', () => {
  const check = (width,height,w,h,actor,target) => {
    const r = actionFrame(width,height,w,h,[actor,target]);
    assert.ok(r.width >= 236 && r.height >= 140 && r.x >= 8 && r.y >= 8);
    assert.ok(r.x + r.width <= width - 59 && r.y + r.height <= height - 7);
    for (const p of [actor,target]) {
      assert.ok(r.x >= p.x + p.radius || r.x + r.width <= p.x - p.radius ||
        r.y >= p.y + p.radius || r.y + Math.min(h,r.height) <= p.y - p.radius,JSON.stringify({r,p}));
    }
    return r;
  };
  const chat = check(633,388,332,314,{x:174,y:223,radius:16},{x:301,y:223,radius:16});
  assert.ok(chat.width < 332);
  const mobile = check(380,514,312,319,{x:105,y:238,radius:10},{x:180,y:238,radius:10});
  assert.ok(mobile.y > 248 && mobile.height < 319);
  for (const x of [30,690]) for (const y of [26,535]) {
    check(784,566,332,320,{x:350,y:260,radius:22},{x,y,radius:22});
  }
});

test('lecture en combat : portée explicite et symbole indépendant du type de tour', () => {
  assert.equal(actionRange({portee:1},true),'1 case');
  assert.equal(actionRange({portee:7},true),'7 cases');
  assert.equal(actionGlyph({id:'weapon',label:'Arc de frêne'}),'bow');
  assert.equal(actionGlyph({id:'weapon',label:'Marche de l’ombre'}),'sword');
  assert.equal(actionGlyph({sortIdx:0,damageTypeId:'glace'}),'snowflake');
  assert.equal(actionGlyph({sortIdx:2,damageTypeId:'lumière'}),'sun');
  assert.equal(actionGlyph({sortIdx:2,isHeal:true}),'heart');
  assert.equal(actionGlyph({sortIdx:1,_itemAction:{}}),'bag');
});

test('la portée compacte distingue soi, une cible, plusieurs et les zones', () => {
  assert.equal(actionRange({ targetSelf:true, portee:0 }), 'Sur soi');
  assert.equal(actionRange({ portee:1 }), '1 c.');
  assert.equal(actionRange({ portee:8, zoneW:3, zoneH:2 }), 'Zone 3×2 · 8 c.');
  assert.equal(actionRange({ portee:8, zoneW:3, zoneH:1, nbCibles:2 }), '2 zones 3×1 · 8 c.');
  assert.equal(actionRange({ portee:4, nbCibles:3 }), '3 cibles · 4 c.');
});

test('le filtrage reste discret et respecte le verrou du deck en combat', () => {
  const section = { id:'ice', title:'Glace', count:1 };
  const same = { deckCount:1, spellCount:1, locked:false };
  assert.equal(actionFilters([section], same), '');
  const groups = [section, { id:'frost',title:'Givre <&>',count:2,allCount:7 }];
  const filters = actionFilters(groups, { ...same, locked:true, spellCount:8 });
  assert.match(filters, /class="vtt-action-scope"[^>]+disabled/);
  assert.match(filters, /class="vtt-action-search"/);
  assert.match(filters, /Givre &lt;&amp;&gt;/);
  assert.doesNotMatch(actionFilters(groups, { ...same, spellCount:8 }), /disabled/);
  assert.doesNotMatch(actionFilters(groups, same), /vtt-action-scope/);
});

test('type, recherche et deck se cumulent sans rendre disponible un sort hors deck', () => {
  const rows = [
    {name:'eclair',actionMode:'action'},
    {name:'pas eclair',actionMode:'action_bonus'},
    {name:'potion',_itemAction:{actionType:'bonus'}},
    {name:'garde',modeAction:'réaction'},
    {name:'riposte',actionType:'reaction',deckState:'out'},
  ].map(opt => ({...opt, actionKind:actionKind(opt)}));
  const visible = (kind, q='', all=false) => rows.filter(row => matchesAction(row,kind,q,all)).map(row => row.name);
  assert.deepEqual(visible('action'),['eclair']);
  assert.deepEqual(visible('bonus'),['pas eclair','potion']);
  assert.deepEqual(visible('bonus','eclair'),['pas eclair']);
  assert.deepEqual(visible('reaction'),['garde']);
  assert.deepEqual(visible('reaction','ri'),[]);
  assert.deepEqual(visible('reaction','',true),['garde','riposte']);
  assert.equal(visible('').length,4);
});

test('paysage bas : réserver en priorité la moitié du terrain où se trouve la cible', () => {
  const pion = x => ({x, radius:12});
  assert.equal(actionFlank(630,[pion(570),pion(120)]),'right');
  assert.equal(actionFlank(630,[pion(60),pion(502)]),'left');
  assert.equal(actionFlank(834,[pion(155),pion(404)]),'right');
  assert.equal(actionFlank(834,[pion(738),pion(404)]),'left');
  assert.equal(actionFlank(630,[pion(125),null]),'right');
});

test('le filtre reflète la dépense du tour mais permet encore de consulter les réactions', () => {
  const html = actionKindFilters({ reactionThisTurn:true });
  assert.match(html,/data-filter-kind="" aria-pressed="true"/);
  assert.match(html,/Action bonus · disponible/);
  assert.match(html,/Réaction · utilisée/);
  assert.doesNotMatch(html,/disabled/);
  assert.doesNotMatch(actionKindFilters(null),/utilisée|disponible/);
});

test('une main secondaire plus longue ne remplace ni la main principale ni un sort', () => {
  const weapons = [{ id:'weapon', portee:1 },{ id:'weapon_secondary', portee:4 }];
  const self = { _itemAction:true, portee:99, targetSelf:true };
  const attack = actionReach([...weapons,self]);
  assert.equal(attack.weapon.id,'weapon_secondary');
  assert.equal(attack.weaponRange,4);
  assert.equal(attack.extendedRange,4);
  assert.deepEqual(attack.options,weapons);
  const extended = actionReach([...weapons, {sortIdx:0,portee:7}, self]);
  assert.equal(extended.weaponRange,4);
  assert.equal(extended.extendedRange,7);
  assert.equal(extended.extendedLabel,'Sorts');
  assert.equal(actionReach([...weapons,{sortIdx:'i1',_itemAction:true,portee:9}]).extendedLabel,'Objets');
  assert.equal(actionReach([self]).weaponRange,0);
});
