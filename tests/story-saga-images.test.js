import test from 'node:test';
import assert from 'node:assert/strict';
import { storyView, storyChapters, storyBoard, storyLinks, chapterGrid } from '../assets/js/features/story-board.js';
import { boardHtml } from '../assets/js/features/story-board-ui.js';

const entries = [
  { id:'b', ordre:'20', titre:'Sans image', axe:'Nord' },
  { id:'c', ordre:20, titre:'Le puits', statut:'En attente', axe:'Nord', imageUrl:'futur.jpg', liens:['a'] },
  { id:'a', ordre:3, titre:'Départ', statut:'En cours', axe:'Sud', liens:['a','c','c','secret','hors'] },
  { id:'d', ordre:20, titre:'Les ruines', statut:'En cours', axe:'Sud' },
  { id:'z', ordre:60, titre:'Épilogue', liens:'ancien format' },
];

function view(missions = entries, id = '') {
  const chapters = storyChapters(entries);
  const links = storyLinks([...entries,{id:'hors',acte:'Acte II',titre:'Autre acte'}]);
  const board = storyBoard(missions, chapters, ['Sud','Nord'], id);
  const html = boardHtml({ ...board, chapters, links, act:'Acte I', size:180,
    total:missions.length, mine:new Set(), color:() => '#336699', portraits:() => '' });
  return { ...board, html, links };
}

test('Chapitre unique : adapter le cadrage à la hauteur, garder deux colonnes sur téléphone et respecter le zoom', () => {
  for (const [width,height,gap,compact] of [[750,434,16,true],[837,514,16,true],[1224,678,22,false]]) {
    const grid = chapterGrid(13,width,height,gap);
    assert.equal(grid.cols,5);
    assert.equal(grid.compact,compact);
    assert.ok(grid.art >= 60);
    assert.ok(grid.size * grid.cols + (grid.cols-1) * gap <= width);
    assert.ok((grid.art + (compact ? 68 : 111)) * 3 + gap * 2 <= height);
  }
  assert.equal(chapterGrid(13,276,330,16).cols,2);
  assert.equal(chapterGrid(13,910,610,16,240).cols,3);
  assert.equal(chapterGrid(1,1540,760,22).size,540);
});

test('Même chapitre et même axe : la galerie occupe la largeur sans renuméroter ni exposer une mission cachée', () => {
  const { html } = view(entries.slice(0,2),'c');
  assert.match(html,/sb-linear sb-spread/);
  assert.equal(html.match(/data-card=/g)?.length,2);
  assert.match(html,/data-card="c" data-chapter="2" aria-pressed="true"/);
  assert.doesNotMatch(html,/secret|Modifier|data-card="a"/);
  assert.match(html,/data-follow="a"/); // mission visible, mais hors filtre
  assert.doesNotMatch(view().html,/sb-spread/);
});

test('Les illustrations d’un chapitre sans axe gardent les titres et les extraits sans injecter de balise', () => {
  const { html } = view([{...entries[4], titre:'<Finale>', description:'Dénouement <ici>.'}]);
  assert.match(html,/sb-linear sb-noaxis/);
  assert.match(html,/&lt;Finale&gt;/);
  assert.match(html,/sb-excerpt">Dénouement &lt;ici&gt;\./);
  assert.doesNotMatch(html,/sb-spread|<Finale>|<ici>/);
});

test('Parcours : les missions à venir conservent leur illustration, même à côté d’une mission sans image', () => {
  const { html } = view();
  assert.match(html, /data-card="c"[^>]*>\s*<span class="sb-art">\s*<img src="futur.jpg"/);
  assert.match(html, /data-card="b"[^>]*>\s*<span class="sb-art">\s*<span class="sb-initial">02/);
  assert.equal((html.match(/data-card=/g) || []).length, entries.length);
});

test('Les ordres numériques et texte équivalents se partagent un chapitre ; les filtres ne le renumérotent pas', () => {
  const { rows, columns, live, current } = view();
  assert.deepEqual(columns.map(c => c.n),[1,2,3]);
  assert.deepEqual(columns[1].cards.map(m => m.id),['d','b','c']);
  assert.deepEqual(rows.map(a => a.name),['Sud','Nord','']);
  assert.deepEqual(rows[1].cells.get(2).map(m => m.id),['b','c']);
  assert.equal(current.id, 'a');
  assert.deepEqual(live.map(m => m.id),['a','d']);
  assert.equal(view([entries[0]]).columns[0].n,2);
  assert.equal(view(entries,'b').current.id,'b');
});

test('Les liens restent orientés et relient les actes sans révéler les missions hors périmètre', () => {
  const { html, links } = view([entries[2]]);
  assert.deepEqual(links.get('a').before.map(m => m.id),['c']);
  assert.deepEqual(links.get('a').after.map(m => m.id),['c','hors']);
  assert.doesNotMatch(html,/secret/);
  assert.match(html,/data-follow="hors"/);
  assert.match(html,/Acte II/);
  assert.deepEqual(links.get('z').after,[]);
});

test('Les liens Aperçu, Carte et Saga rejoignent le Parcours, Liste garde son index', () => {
  for (const key of ['apercu','saga','carte',undefined,'chronique']) assert.equal(storyView(key),'carte');
  assert.equal(storyView('list'),'list');
});
