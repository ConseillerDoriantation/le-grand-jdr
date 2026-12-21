import test from 'node:test';
import assert from 'node:assert/strict';
import { diceFormula, documentText, editorTrigger, editorUrl, mentionMatches, textMatches } from '../assets/js/shared/rich-text-tools.js';
import { rollDice } from '../assets/js/features/chat/chat-format.js';

test('la recherche conserve les indices Quill même après une image, une mention ou un emoji', () => {
  const ops = [
    {insert:'île '},{insert:{image:'carte'}},{insert:'🗺️ '},{insert:{mention:{label:'Île'}}},
    {insert:' Î',attributes:{bold:true}},{insert:'le\nîle'},{insert:{dice:'1d20'}},
  ];
  const text = 'île \uFFFC🗺️ \uFFFC Île\nîle\uFFFC';
  assert.equal(documentText(ops),text);
  assert.deepEqual(textMatches(ops,'île'),[0,text.indexOf('Île'),text.lastIndexOf('île')]);
  assert.deepEqual(textMatches(ops,'île',true),[0,text.lastIndexOf('île')]);
  for (const needle of ['', 'e\nî', '\uFFFC','1d20']) assert.deepEqual(textMatches(ops,needle),[]);
});

test('la recherche est littérale, sans interpréter les caractères des jets comme une expression', () => {
  const ops = [{insert:'[1d20+3] et [1d20+3] : 3.5$ ?'}];
  assert.deepEqual(textMatches(ops,'[1d20+3]'),[0,12]);
  assert.deepEqual(textMatches(ops,'3.5$'),[23]);
  assert.deepEqual(textMatches(ops,'3.5?'),[]);
});

test('les déclencheurs ne mangent pas les préfixes et ignorent les URL et adresses mail', () => {
  assert.deepEqual(editorTrigger('Bonjour, @Maël'),{type:'mention',query:'Maël',length:5});
  assert.deepEqual(editorTrigger('«@Jean-Paul'),{type:'mention',query:'Jean-Paul',length:10});
  assert.deepEqual(editorTrigger('/sépa'),{type:'slash',query:'sépa',length:5});
  assert.equal(editorTrigger('@').type,'mention');
  assert.equal(editorTrigger('/').type,'slash');
  for (const str of ['http://exemple.fr/lien','test@serveur','a/b','ajout /titre','@nom ', 'un [1d', '[]','[42]','[2d6+]']) {
    assert.equal(editorTrigger(str),null,str);
  }
});

test('les jets cliquables et le chat comprennent la même formule, y compris les groupes de dés', () => {
  for (const str of ['d20', '2D6 + 1d4 - 3','1d8-2','100d6','1d1000','2d12+4-1d8']) {
    const formula = diceFormula(str);
    assert.ok(formula);
    assert.equal(rollDice(formula,()=>0).expr,formula);
    assert.equal(editorTrigger(`lance [${str}]`)?.length,str.length+2);
  }
  for (const str of ['','-1d20','0d6','1d0','[d20]','101d4','d1001','d20+','d20++4','4d6-+2','6+4','1d20 test']) {
    assert.equal(diceFormula(str),'',str);
  }
});

test('les mentions privilégient les noms exacts, puis les débuts de noms et les détails, sans doublons', () => {
  const types = { personnage:{label:'Personnages'},joueur:{label:'Joueurs'},objet:{label:'Objets'} };
  const names = [
    {kind:'personnage',ref:'x',label:'Léa',detail:'Marin'},
    {kind:'joueur',ref:'u',label:'Amarin'},
    {kind:'joueur',ref:'u',label:'Amarin'},
    {kind:'objet',ref:'s',label:'Marine'},
    {kind:'personnage',ref:'m',label:'Marin'},
  ];
  assert.deepEqual(mentionMatches(names,'marin','',types).map(m=>m.ref),['m','s','u','x']);
  assert.deepEqual(mentionMatches(names,'lea','personnage',types).map(m=>m.ref),['x']);
  assert.deepEqual(mentionMatches(names,'mar','objet',types).map(m=>m.ref),['s']);
  assert.equal(mentionMatches(names,'','lieu',types).length,0);
});

test('les liens et images acceptent les adresses usuelles et refusent les protocoles non pris en charge', () => {
  assert.equal(editorUrl('exemple.fr/a b'),'https://exemple.fr/a%20b');
  assert.equal(editorUrl('contact@exemple.fr'),'mailto:contact@exemple.fr');
  assert.equal(editorUrl('#chapitre'),'#chapitre');
  assert.equal(editorUrl('https://github.com/Groupe/jeu/blob/main/images/un plan.jpg',true),'https://groupe.github.io/jeu/images/un%20plan.jpg');
  assert.equal(editorUrl('mailto:test@example.org',true),'');
  assert.equal(editorUrl('https://res.cloudinary.com/demo/image/upload/test.png',true),'');
  for (const raw of ['javascript:alert(1)','ftp://site.fr','//site.fr','https://user:pass@site.fr','data:text/html,test','http:','trop court','/\\site.fr']) {
    assert.equal(editorUrl(raw),'',raw);
  }
});
