import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { sortCreatures, summaryValue, actionFieldPatch, copyCombat, editorCreature, withoutCreatureRow, modelResults, libraryRows, copyAbility, playerTerms, playerFindings } from '../assets/js/features/bestiary-workspace.js';
import { carnetProgress,carnetFieldRows,carnetAttackRows } from '../assets/js/shared/bestiary-carnet.js';
import { changeInteraction, damageRows, prepareDefenses, defenseCount, previewProfile, renderDefenses } from '../assets/js/features/bestiary-defenses.js';
import { PROFILS, TRAIT_TPL, beastTraitMods, fxAllowed } from '../assets/js/shared/creature-rules.js';
import { bestiaryDocument } from '../assets/js/features/bestiary-export.js';

test('édition depuis l’aperçu : zéro, absence et valeurs incohérentes ne se confondent pas', () => {
  assert.equal(summaryValue('force',''),null);
  assert.equal(summaryValue('force','0'),0);
  assert.equal(summaryValue('initiative','-1'),-1);
  assert.equal(summaryValue('ca','18'),18);
  assert.equal(summaryValue('ca','12.5'),undefined);
  assert.equal(summaryValue('pvMax','-8'),undefined);
  assert.equal(summaryValue('tokenW','8'),undefined);
  assert.equal(summaryValue('rang','elite',[{id:'elite'}]),'elite');
  assert.equal(summaryValue('rang','boss',[{id:'elite'}]),undefined);
  assert.equal(summaryValue('nom','   '),undefined);
  assert.equal(summaryValue('nom','Maître\n  des abîmes '),'Maître des abîmes');
  assert.equal(summaryValue('description','  Un\ntexte  '),'Un\ntexte');
  assert.equal(summaryValue('hidden','true'),undefined);
});

test('la correction rapide respecte le coût calculé, la cible et la composition des sorts', () => {
  const classic = { designMode:'classic',costResource:'pv',pmOverride:3,classicTarget:'enemy' };
  const rune = { nom:'Sceau',runes:['Amplification'],portee:6,pm:5 };
  assert.deepEqual(actionFieldPatch(classic,'pm','0'),{ pm:0, pmOverride:null });
  assert.deepEqual(actionFieldPatch(classic,'portee','7'),{ portee:7 });
  assert.deepEqual(actionFieldPatch(classic,'actionMode','reaction'),{ actionMode:'reaction' });
  assert.equal(actionFieldPatch(classic,'actionMode','autre'),null);
  for (const v of ['-2','1.5','100','','toto']) assert.equal(actionFieldPatch(classic,'cooldownTurns',v),null);
  assert.equal(actionFieldPatch({...classic,classicTarget:'self'},'portee','7'),null);
  assert.equal(actionFieldPatch({...classic,costResource:'none'},'pm','7'),null);
  for (const k of ['pm','portee','runes','actionMode','cooldownTurns','id']) assert.equal(actionFieldPatch(rune,k,'3'),null);
  assert.deepEqual(actionFieldPatch(rune,'nom',' Sceau renforcé '),{nom:'Sceau renforcé'});
  assert.equal(actionFieldPatch(rune,'nom','  '),null);
  assert.deepEqual(actionFieldPatch(rune,'effet','A\nB'),{effet:'A\nB'});
  assert.equal(rune.nom,'Sceau');
});

test('la capacité Soins inversés active le modificateur de la table sans transformer le modèle libre', () => {
  const tpl = TRAIT_TPL.find(t => t.lbl === 'Soins inversés');
  assert.ok(fxAllowed(tpl.t.quand.k).some(f => f.k === 'soininv'));
  assert.equal(beastTraitMods([tpl.t]).soininv,true);
  assert.equal(beastTraitMods([TRAIT_TPL.at(-1).t]).soininv,false);
});

test('les trois familles de défenses sont modifiables ensemble, y compris les règles hors catalogue', () => {
  const c = {id:'b1',immunites:['feu'],formesAttaque:{contact:{degats:'res'}},resistEtats:[{t:'old',label:'<auparavant>',k:'imm'}]};
  const html = renderDefenses(c,[{id:'feu',label:'Feu'}],[]);
  assert.equal((html.match(/data-bst-action="toggleRules"/g) || []).length,3);
  assert.match(html,/3 règles actives/);
  assert.match(html,/data-bst-action="formSet"[^>]+data-ax="degats"/);
  assert.match(html,/data-bst-action="setEtatRel"[^>]+data-t="old"/);
  assert.match(html,/&lt;auparavant&gt; \(hors catalogue\)/);
  assert.match(html,/data-bst-action="setRel"[^>]+data-t="feu"/);
  assert.doesNotMatch(html,/setRelGuess|<auparavant>/);
});

test('le tri du bestiaire laisse les niveaux inconnus à la fin et préserve l’ordre manuel', () => {
  const creatures = [{ nom:'Vase' },{ nom:'Hôte 10', niveau:3 },{ nom:'Hôte 2', niveau:'3' },{ nom:'Aigle', niveau:11 }];
  const names = order => sortCreatures(creatures,order).map(c => c.nom);
  assert.deepEqual(names('name'), ['Aigle','Hôte 2','Hôte 10','Vase']);
  assert.deepEqual(names('high'), ['Aigle','Hôte 2','Hôte 10','Vase']);
  assert.deepEqual(names('level'), ['Hôte 2','Hôte 10','Aigle','Vase']);
  assert.deepEqual(names('manual'), ['Vase','Hôte 10','Hôte 2','Aigle']);
});

test('la recherche de modèle trouve types, lieux et rangs, sans injecter les noms dans le HTML', () => {
  const creatures = [{ nom:'<Prêtresse>', id:'1', type:'Céleste', environnement:'Île', rang:'e' }];
  const rank = v => v === 'e' ? 'Élite' : '';
  for (const search of ['Pretresse','celeste','ile','elite']) {
    const results = modelResults(creatures,search,rank);
    assert.match(results,/&lt;Prêtresse&gt;/);
    assert.doesNotMatch(results,/<Prêtresse>/);
  }
  assert.doesNotMatch(modelResults(creatures,'griffon',rank),/useModel/);
});

test('emprunter un pouvoir : recherche, mode hérité et clone indépendant de la ligne d’origine', () => {
  const garde = { id:'garde',nom:'Sentinelle de givre',type:'Géant',
    armesNaturelles:[{ id:'crocs',nom:'Mâchoire',referenceSort:true,effets:[{f:'2d6'}] }],
    actions:[{id:'gel',nom:'Poussière glacée'}], traits:[{nom:'Maître du gel',carnetId:'ancien'}] };
  const existing = [{...garde,id:'moi'},garde,{id:'vide'}];
  const rows = (group,q) => libraryRows(existing,'moi',group,q);
  assert.deepEqual(rows('attacks','geant').map(r => r.field), ['armesNaturelles','actions']);
  assert.equal(rows('attacks','sentinelle').length,2);
  assert.equal(rows('attacks','machoire').length,1);
  assert.deepEqual(rows('weapons','geant').map(r => r.field), ['armesNaturelles']);
  assert.deepEqual(rows('spells','geant').map(r => r.field), ['actions']);
  assert.equal(rows('weapons','poussiere').length,0);
  assert.equal(rows('spells','machoire').length,0);
  assert.equal(rows('spells','poussiere')[0].index,0);
  assert.equal(rows('traits','maitre').length,1);
  const a = copyAbility(garde.armesNaturelles[0],'armesNaturelles','nouvelle');
  assert.equal(a.id,'nouvelle');
  assert.equal(a.referenceSort,undefined);
  a.effets[0].f = '1d4';
  assert.equal(garde.armesNaturelles[0].effets[0].f,'2d6');
  assert.deepEqual(copyAbility(garde.traits[0],'traits','t1'),{nom:'Maître du gel'});
  assert.equal(copyAbility(garde.actions[0],'actions','neige').id,'neige');
});

test('l’édition détache les anciens textes du cache sans modifier les lignes voisines', () => {
  const cached = { nom:'Renard', traits:['Discrétion',{nom:'Alerte',fx:[{k:'aura'}]}],
    butins:'Talisman', armesNaturelles:[{nom:'Griffes'}] };
  const draft = editorCreature(cached);
  assert.equal(draft.traits[0].nom,'Discrétion');
  assert.equal(draft.armesNaturelles[0].id,'idx_0');
  assert.equal(draft.butins[0].nom,'Talisman');
  draft.traits[0].nom = 'Évasion';
  draft.traits[1].fx[0].k = 'autre';
  assert.equal(cached.traits[0],'Discrétion');
  assert.equal(cached.traits[1].fx[0].k,'aura');
  assert.equal(cached.armesNaturelles[0].id,undefined);
});

test('les notes de capacités et de butin restent sur leur ligne après suppression et ajout', () => {
  for (const [field,prefix] of [['traits','tr'],['butins','but']]) {
    const rows = [{nom:'Avant'},{nom:'Reste'},{nom:'Fin'}];
    const creature = { [field]:withoutCreatureRow(rows,field,0) };
    assert.deepEqual(rows,[{nom:'Avant'},{nom:'Reste'},{nom:'Fin'}]);
    creature[field].push({nom:'Autre',carnetId:'a_nouveau'});
    const keys = carnetFieldRows(creature,field).map(([name]) => name);
    assert.deepEqual(keys,[prefix+'_nom_1',prefix+'_nom_2',prefix+'_nom_a_nouveau']);
    const entry = { deductions:{[prefix+'_nom_0']:'Donnée supprimée',[prefix+'_nom_2']:'Encore là'},
      certainties:{['ded:'+prefix+'_nom_2']:true} };
    assert.deepEqual(carnetProgress(creature,entry),{pct:14,filled:1,confirmed:1,total:7});
    creature[field] = withoutCreatureRow(creature[field],field,0);
    assert.deepEqual(carnetFieldRows(creature,field).map(([k])=>k),keys.slice(1));
  }
  const actions = withoutCreatureRow([{nom:'A'},{nom:'B'}],'actions',0);
  assert.equal(carnetAttackRows({actions})[0].keys[0],'act_nom_idx_1');
});

test('synthèse du carnet : les observations actuelles sont accessibles sans les valeurs du MJ', () => {
  const beast = { actions:[{id:'secret',nom:'Danse de mort'}],traits:[{nom:'Furie'}],
    butins:[{nom:'Pièce antique'}], immunites:['feu'] };
  const visible = {observations:carnetAttackRows(beast),traits:carnetFieldRows(beast,'traits'),
    butins:carnetFieldRows(beast,'butins'),hasOr:false};
  const types = [{id:'feu',label:'Feu'},{id:'froid',label:'Froid'}];
  assert.equal(playerFindings(visible,{},types),'');
  const track = { deductions:{act_effet_secret:'Brûle <i>longtemps</i>',tr_nom_0:'Enragée',tr_desc_1:'Effacé',
    but_qte_0:'1d4',but_nom_or:'Monnaie'},certainties:{'ded:tr_nom_0':true},
    relGuess:{faiblesses:['froid'],immunites:['ancien']} };
  const html = playerFindings(visible,track,types);
  assert.match(html,/data-section="s-atk" data-key="act_effet_secret"/);
  assert.match(html,/data-section="s-loot" data-key="but_qte_0"/);
  assert.match(html,/&lt;i&gt;longtemps/);
  assert.equal((html.match(/class="bst-verified"/g) || []).length,1);
  for (const str of [html,playerTerms(beast,track,types)]) {
    assert.match(str,/Enragée/);
    assert.match(str,/Faiblesse.*Froid/);
    assert.doesNotMatch(str,/Feu|Effacé|Danse de mort|Furie|Pièce antique|Monnaie/);
  }
});

test('un modèle de combat ne remplace ni le brouillon ni ses récompenses et reste indépendant', () => {
  const target = { id:'draft', nom:'Crocs', type:'Bête', description:'Hiver', imageUrl:'loup.jpg',
    dangerositeXp:45, hidden:true, butins:[{ nom:'Peau' }], or:'2d4', attaques:[{}], pvMax:10, immunites:['feu'] };
  const model = { id:'wolf', nom:'Loup', hidden:false, or:'3d8', pvMax:27, force:14,
    armesNaturelles:[{ effets:[{k:'etat'}] }], formesAttaque:{ zone:{degats:'vul'} } };
  const c = copyCombat(target,model);
  for (const key of ['id','nom','type','description','imageUrl','dangerositeXp','hidden','butins','or']) {
    assert.deepEqual(c[key],target[key],key);
  }
  assert.equal(c.pvMax,27);
  assert.equal(c.force,14);
  const older = copyCombat({stats:{force:12}},{stats:{intelligence:'18'}});
  assert.equal(older.intelligence,18);
  assert.equal(older.force,null);
  assert.equal(c.attaques,undefined);
  assert.equal(c.immunites,undefined);
  c.armesNaturelles[0].effets.length = 0;
  c.formesAttaque.zone.degats = 'res';
  assert.equal(model.armesNaturelles[0].effets.length,1);
  assert.equal(model.formesAttaque.zone.degats,'vul');
  assert.equal(target.pvMax,10);
});

test('les interactions de dégâts restent exclusives, sans toucher aux autres éléments ni aux anciennes valeurs', () => {
  const old = { resistances:['feu','gel'], immunites:['feu','poison'], faiblesses:['feu'] };
  const changed = changeInteraction(old,'feu','absorptions');
  assert.deepEqual(changed,{ resistances:['gel'], immunites:['poison'], faiblesses:[], absorptions:['feu'] });
  assert.equal(defenseCount(changeInteraction(changed,'feu','')),2);
  assert.deepEqual(old.faiblesses,['feu']);
  const rows = damageRows('b1',changed,[{ id:'feu', label:'Feu' }],true);
  assert.match(rows,/setRelGuess/);
  assert.match(rows,/Inconnu/);
  assert.match(rows,/hors catalogue/);
  assert.doesNotMatch(rows,/data-bst-action="setRel"/);
  assert.match(damageRows('b1',old,[],false,false),/disabled/);
});

test('un profil de défense utilise le catalogue de cette aventure et distingue un profil vide de la remise à zéro', () => {
  const pos = PROFILS.findIndex(p => p.lbl === 'Mort-vivant');
  const prepared = prepareDefenses(PROFILS[pos],[{id:'poison'}],[{id:'charmed',label:'Charmé'}]);
  assert.deepEqual(prepared.immunites,['poison']);
  assert.deepEqual(prepared.resistances,[]);
  assert.deepEqual(prepared.resistEtats,[{t:'charmed',k:'imm',label:'Charmé'}]);
  assert.equal(defenseCount(prepared),2);
  assert.doesNotMatch(previewProfile(pos,[],[]),/applyProfil/);
  assert.match(previewProfile(PROFILS.findIndex(p => p.lbl === 'Aucun'),[],[]),/Tout réinitialiser/);
});

test('export MJ hors ligne : sommaire, coûts, effets et JSON intacts même avec des caractères HTML', () => {
  const payload = '</script><img src="ghost">';
  const data = { nom:payload, description:'Un & deux', cacheJoueurs:true, stats:{force:11}, tokenW:1, tokenH:2,
    armesNaturelles:[], actions:[{nom:'Lueur',mode:'Action',cout:'4 PV',facts:['Soin'],effet:payload}],
    traits:[{nom:'Vif',regle:'À la fin du tour'}], butins:[{nom:'Peau',quantite:'2d6',chance:17}] };
  const page = bestiaryDocument([{ data, rank:'Élite', attacks:[], defenses:'' }],'Annexe & cie','01/01/2027');
  assert.match(page,/href="#fiche-0"/);
  assert.match(page,/Masquée aux joueurs/);
  assert.match(page,/Action · 4 PV · Soin/);
  assert.match(page,/Peau · × 2d6 · 17 %/);
  assert.doesNotMatch(page,/<img|<script\s+src=/);
  const json = page.match(/id="bestiaire-data">([\s\S]*?)<\/script>/)[1];
  assert.deepEqual(JSON.parse(json),[data]);
});

// Comme pour le carnet, exercer le vrai flux du module sans charger le client Firebase.
const source = readFileSync(new URL('../assets/js/features/bestiary.js',import.meta.url),'utf8');

function draftSession() {
  const functions = ['_isAdminView','_bstNextOrderIndex','_bstNewData','_bstDraftStatus','_bstCheckpoint','_bstFlushDrafts','_bstScheduleDraft','_bstRestoreDraft','_bstQueueSave','_bstCommitDraft'].map(name => {
    const start = source.search(new RegExp('^(?:async )?function '+name+'\\(','m'));
    assert.notEqual(start,-1,name);
    return source.slice(start,source.indexOf('\n}',start)+2);
  });
  const definitions = source.match(/^const (?:BST_DRAFT|_bstCol|_bstIsDraft|_bstDraft|_bstDraftKey) = .*$/gm);
  const store = new Map();
  const STORE = { scope:'av:user:mj',drafts:new Map(), creatures:[{id:'one',ordre:4}] };
  const ctx = { STATE:{ isAdmin:true,user:{uid:'user'}, currentPage:'bestiaire' }, STORE, _bstVisit:1,
    editorCreature, store, clearTimeout(){}, setTimeout(){return 1;},
    sessionStorage:{getItem:k=>store.get(k),setItem:(k,v)=>store.set(k,v),removeItem:k=>store.delete(k)},
    _defaultRankId:()=> 'basic', _bstUpdateGuide(){}, _bstScrollToSection(){}, _bstSyncRoute(){}, _render(){},
    document:{ querySelector(){},getElementById(){} }, errors:[], writes:[], showNotif(){},
    addToCol:(col,data) => { ctx.writes.push({col,data}); return Promise.resolve('two'); },
    notifySaveError:err => ctx.errors.push(err),
  };
  const api = runInNewContext([...definitions,...functions,
    'STORE.activeId = BST_DRAFT;',
    'STORE.drafts.set(_bstCol(),{data:_bstNewData(),key:_bstDraftKey(_bstCol())});',
    '({ flush:_bstFlushDrafts,restore:()=>_bstRestoreDraft(_bstCol()),save:_bstCommitDraft, edit:p=>_bstQueueSave(BST_DRAFT,p), draft:_bstDraft })',
  ].join('\n'),ctx);
  return { ...api, ctx, STORE };
}

test('la reprise de brouillon est propre au compte, à l’aventure et au recueil ; quota sans version périmée', async () => {
  const { edit, save, draft, flush, restore, ctx, STORE } = draftSession();
  edit({nom:'Sentinelle'});
  assert.equal(ctx.store.size,0);
  flush();
  assert.equal(ctx.store.size,1);
  STORE.drafts.clear();
  STORE.currentCol = 'bestiary_sud';
  restore();
  assert.equal(draft(),undefined);
  STORE.currentCol = 'bestiary';
  STORE.scope = 'av2:user:mj';
  restore();
  assert.equal(draft(),undefined);
  STORE.scope = 'av:user:mj';
  restore();
  assert.equal(draft().data.nom,'Sentinelle');
  ctx.sessionStorage.setItem = () => { throw Error('quota'); };
  edit({nom:'Nouvelle saisie'});
  flush();
  assert.equal(ctx.store.size,0);
  assert.equal(draft().unavailable,true);
  await save();
  assert.equal(ctx.writes[0].data.nom,'Nouvelle saisie');
});

test('la création exige un nom, ne publie pas le brouillon et ignore le double clic', async () => {
  const { edit, save, draft, ctx, STORE } = draftSession();
  edit({nom:' ', pvMax:10});
  await save();
  edit({nom:'   Dryade  ', pvMax:25});
  assert.equal(ctx.writes.length,0);
  assert.equal(draft().dirty,true);
  await Promise.all([save(),save()]);
  assert.equal(ctx.writes.length,1);
  const { col, data } = ctx.writes[0];
  assert.equal(col,'bestiary');
  assert.equal(data.nom,'Dryade');
  assert.equal(data.pvMax,25);
  assert.equal(data.ordre,5);
  assert.equal(data.hidden,true);
  assert.equal('id' in data,false);
  assert.equal(draft(),undefined);
  assert.equal(STORE.activeId,'two');
  assert.equal(STORE.section,'s-summary');
});

test('la création refusée garde un brouillon réutilisable, sans validation possible en vue joueur', async () => {
  const { edit, save, draft, ctx, STORE } = draftSession();
  edit({nom:'Golem'});
  const write = ctx.addToCol;
  ctx.addToCol = async () => { throw new Error('données non enregistrées'); };
  await save();
  assert.equal(ctx.errors.length,1);
  assert.equal(draft().data.nom,'Golem');
  assert.equal(draft().saving,false);
  ctx.addToCol = write;
  STORE.role = 'player';
  edit({nom:'Renommé'});
  await save();
  assert.equal(draft().data.nom,'Golem');
  assert.equal(ctx.writes.length,0);
  STORE.role = 'admin';
  await save();
  assert.equal(ctx.writes.length,1);
});

test('une confirmation tardive ne rouvre pas une fiche après un changement de bestiaire', async () => {
  const { edit, save, ctx, STORE } = draftSession();
  edit({nom:'Guetteur'});
  const pending = save();
  STORE.currentCol = 'bestiary_2';
  STORE.activeId = null;
  await pending;
  assert.equal(ctx.writes[0].col,'bestiary');
  assert.equal(STORE.activeId,null);
  assert.equal(STORE.creatures.length,1);
});
