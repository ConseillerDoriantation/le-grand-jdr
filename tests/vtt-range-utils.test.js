import test from 'node:test';
import assert from 'node:assert/strict';
import {
  directTargetIssue, forcedMoveDestination, rangeApproach, rangeAttackCells, rangeAttackOutline, rangeContour, rangeHintPosition, rangeDestination, rangeMoveCells, rangeWallHit,
} from '../assets/js/features/vtt/vtt-range-utils.js';

test('rangeContour: une case produit une boucle de quatre sommets', () => {
  const loops = rangeContour(new Set(['2,3']));
  assert.equal(loops.length, 1);
  assert.equal(loops[0].length, 4);
});

test('rangeContour: un diamant de rayon 2 reste une seule boucle', () => {
  const cells = new Set();
  for (let c = -2; c <= 2; c++) for (let r = -2; r <= 2; r++) if (Math.abs(c) + Math.abs(r) <= 2) cells.add(`${c},${r}`);
  assert.equal(rangeContour(cells).length, 1);
});

test('rangeContour: deux cases diagonales ne perdent aucune arête', () => {
  const loops = rangeContour(new Set(['0,0', '1,1']));
  assert.equal(loops.reduce((sum, loop) => sum + loop.length, 0), 8);
});

test('rangeWallHit garde le premier contact malgré les segments inversés et lointains', () => {
  const corner = { x1: 2, y1: 2, x2: 2, y2: -4 };
  const walls = [
    { x1: 9, y1: 0, x2: 9, y2: 1 },
    { x1: 3, y1: 8, x2: 3, y2: 3 },
    { x1: 1, y1: 2, x2: 1, y2: 0, blocksMovement: false },
    corner,
  ];
  assert.equal(rangeWallHit(.5,.5,4.5,4.5,walls)?.wall,corner);
  assert.equal(rangeWallHit(4.5,4.5,.5,.5,walls)?.wall,walls[1]);
  assert.equal(rangeWallHit(.5,.5,1.5,1.5,walls),null);
});

test('rangeWallHit ignore une porte ouverte', () => {
  const closed = [{ x1: 1, y1: 0, x2: 1, y2: 2, blocksMovement: true }];
  assert.ok(rangeWallHit(.5, .5, 1.5, .5, closed));
  assert.equal(rangeWallHit(.5, .5, 1.5, .5, [{ ...closed[0], blocksMovement: false }]), null);
});

test('rangeMoveCells ligne: mur bloqué, porte ouverte', () => {
  const args = { token: { col: 0, row: 0 }, cols: 5, rows: 3, remaining: 3, walls: [{ x1: 1, y1: 0, x2: 1, y2: 3, blocksMovement: true }] };
  assert.equal(rangeMoveCells({ ...args, mode: 'line' }).get('2,0')?.kind, 'blocked');
  assert.equal(rangeMoveCells({ ...args, walls: [{ ...args.walls[0], blocksMovement: false }], mode: 'line' }).get('2,0')?.kind, 'move');
});

test('rangeMoveCells path: traverse une ouverture et compte le coût réel', () => {
  const walls = [
    { x1: 1, y1: 0, x2: 1, y2: 2, blocksMovement: true },
    { x1: 1, y1: 3, x2: 1, y2: 5, blocksMovement: true },
  ];
  const cells = rangeMoveCells({ token: { col: 0, row: 0 }, cols: 5, rows: 5, remaining: 8, walls, mode: 'path' });
  assert.equal(cells.get('2,0')?.cost, 6);
  assert.equal(cells.get('2,0')?.kind, 'move');
});

test('rangeMoveCells path: toute l’empreinte d’un grand token respecte le mur', () => {
  const cells=rangeMoveCells({ token:{col:0,row:0,w:2,h:2}, cols:5, rows:5, remaining:2,
    walls:[{x1:2,y1:0,x2:2,y2:5,blocksMovement:true}], mode:'path' });
  assert.equal(cells.get('1,0')?.kind,'blocked');
});

test('rangeMoveCells course: 7 présent, 10 absent avec 3 + 6', () => {
  const cells = rangeMoveCells({ token: { col: 0, row: 0 }, cols: 12, rows: 2, remaining: 3, courseExtra: 6 });
  assert.equal(cells.get('7,0')?.kind, 'course');
  assert.equal(cells.has('10,0'), false);
});

test('rangeApproach prend la moins coûteuse, ignore les cases occupées et renvoie null hors portée', () => {
  const cells = new Map([
    ['2,0', { c: 2, r: 0, cost: 5, kind: 'move' }],
    ['3,0', { c: 3, r: 0, cost: 3, kind: 'move' }],
  ]);
  const base = { token: { col: 0, row: 0 }, target: { col: 4, row: 0 }, cells, range: 2 };
  assert.equal(rangeApproach(base).best.c, 3);
  assert.equal(rangeApproach({ ...base, occupied: new Set(['3,0']) })?.best.c, 2);
  assert.equal(rangeApproach({ ...base, range: 1, occupied: new Set(['3,0']) }), null);
});

test('le contour projeté suit exactement les cases atteignables avec le pion au centre et aux bords', () => {
  const sorted = loops => loops.flat().map(point => point.join(',')).sort();
  for (const range of [0,1,1.5,2,4,50]) for (const w of [1,3]) for (const h of [1,2]) {
    const dims = {w,h};
    for (const from of [{col:0,row:0},{col:5,row:4},{col:12-w,row:10-h}]) {
      const options = {from,dims,range,cols:12,rows:10};
      const cells = rangeAttackCells(options);
      for (let dx=0;dx<w;dx++) for (let dy=0;dy<h;dy++) cells.add([from.col+dx,from.row+dy].join(','));
      const loops = rangeAttackOutline(options);
      assert.equal(loops.length,1);
      assert.deepEqual(sorted(loops),sorted(rangeContour(cells)));
    }
  }
});

test('rangeAttackCells applique Chebyshev en mêlée et Manhattan à distance', () => {
  const melee=rangeAttackCells({from:{col:2,row:2},dims:{w:1,h:1},range:1,cols:6,rows:6});
  assert.equal(melee.has('3,3'),true);
  const ranged=rangeAttackCells({from:{col:2,row:2},dims:{w:1,h:1},range:2,cols:6,rows:6});
  assert.equal(ranged.has('3,3'),true);
  assert.equal(ranged.has('4,3'),false);
});

test('visée directe : les restrictions de cible priment sur la portée, dans les deux sens', () => {
  const friend = { type:'player' }, enemy = { type:'enemy' };
  const buff = { friendlyOnly:true, portee:4 }, attack = { hostileOnly:true, portee:4 };
  assert.match(directTargetIssue(buff, enemy, false, 1), /alliée/);
  assert.match(directTargetIssue(attack, friend, false, 1), /ennemie/);
  assert.equal(directTargetIssue(buff, friend, false, 4), '');
  assert.equal(directTargetIssue(attack, enemy, false, 2), '');
  assert.match(directTargetIssue(attack, enemy, false, 5), /portée/);
  assert.match(directTargetIssue({ portee:0 }, friend, false, 1), /portée/);
  assert.equal(directTargetIssue({ portee:3 }, friend, false, 1), ''); // sans restriction
  assert.equal(directTargetIssue(buff,enemy,false,1,enemy),'');
  assert.match(directTargetIssue(buff,friend,false,1,enemy),/alliée/);
  assert.equal(directTargetIssue(attack,friend,false,1,enemy),'');
  assert.match(directTargetIssue(attack,enemy,false,1,enemy),/ennemie/);
  assert.equal(directTargetIssue(buff,friend,false,1,{type:'npc'}),'');
  assert.equal(directTargetIssue(buff,enemy,true,0,enemy),'');
});

test('visée sur soi : soins et effets personnels restent distincts des attaques', () => {
  const src = { type:'player' };
  assert.match(directTargetIssue({}, src, true, 0), /lanceur/);
  for (const key of ['targetSelf','isHeal','isEnchant','isRegen','isUtil','friendlyOnly','isCaSort','_itemAction']) {
    assert.equal(directTargetIssue({ [key]:true }, src, true, 0), '');
  }
  assert.equal(directTargetIssue({ targetSelf:true }, { type:'enemy' }, false, 12), '');
});

test('une destination demandée seule correspond à la prévisualisation, avec murs et grands pions', () => {
  const walls = [{ x1:4,y1:1,x2:4,y2:6 }];
  for (const mode of ['line', 'path']) for (const w of [1,2]) {
    const opts = { token:{col:3, row:3,w,h:2}, cols:12, rows:9, mode, walls, remaining:3, courseExtra:5 };
    const displayed = rangeMoveCells(opts);
    for (let c=-1; c<=opts.cols; c++) for (let r=-1; r<=opts.rows; r++) {
      const expected = displayed.get(`${c},${r}`) ?? null;
      assert.deepEqual(rangeDestination(opts,c,r),expected);
      if (expected && expected.kind !== 'blocked') {
        assert.equal(expected.path.length, expected.cost+1);
        assert.deepEqual(expected.path[0], [3,3]);
        assert.deepEqual(expected.path.at(-1), [c,r]);
      }
    }
  }
});

test('zéro déplacement et les limites de carte ne donnent pas de case fantôme', () => {
  const opts = { token:{col:2,row:2}, cols:1000, rows:1000, remaining:0, mode:'path' };
  assert.equal(rangeMoveCells(opts).size,0);
  assert.equal(rangeDestination(opts,3,2),null);
  assert.equal(rangeDestination({...opts, remaining:1000000},-1,2),null);
  assert.equal(rangeDestination({...opts, remaining:1000000},3,2).cost,1);
});

test('poussée et attraction : la cible s’arrête au bord, au lanceur et devant le premier obstacle', () => {
  const line = { source:{col:1,row:3}, target:{col:3,row:3}, distance:5, cols:7, rows:8 };
  assert.deepEqual(forcedMoveDestination(line),{col:6,row:3,moved:3});
  assert.deepEqual(forcedMoveDestination({...line,mode:'pull'}),{col:2,row:3,moved:1});
  assert.equal(forcedMoveDestination({...line,occupied:c=>c===5}).col,4);
  const big = {...line,target:{col:3,row:3,w:2,h:2}};
  assert.equal(forcedMoveDestination(big).col,5);
  const wall = {x1:5,y1:4,x2:5,y2:5};
  assert.equal(forcedMoveDestination({...big,walls:[wall]}).moved,0);
  assert.equal(forcedMoveDestination({...big,walls:[{...wall,blocksMovement:false}]}).moved,2);
  assert.equal(forcedMoveDestination({...big,occupied:(c,r,dim)=>r+dim.h>4 && c+dim.w>5}).moved,0);
});

test('poussée en diagonale : trois points déplacent de deux cases et un mur peut interrompre le trajet', () => {
  const line = {source:{col:0,row:0},target:{col:2,row:2},distance:3,cols:5,rows:6};
  assert.deepEqual(forcedMoveDestination(line),{col:4,row:4,moved:2});
  assert.equal(forcedMoveDestination({...line,walls:[{x1:4,y1:3,x2:4,y2:5}]}).moved,1);
});

test('l’aperçu de déplacement évite le haut de carte, le pupitre et les autres pions', () => {
  const box={width:500,height:300,w:160,h:32,x:125,y:110,cell:32};
  assert.deepEqual(rangeHintPosition(box), {x:125,y:102});
  assert.deepEqual(rangeHintPosition({...box,y:0}), {x:125,y:72});
  assert.deepEqual(rangeHintPosition({...box,avoid:[{left:100,right:140,top:65,bottom:95}]}),{x:125,y:182});
  const edge=rangeHintPosition({...box,x:480,y:260,avoid:[{left:44,right:480,top:250,bottom:299}]});
  assert.ok(edge.x<=415 && edge.y<=250);
});
