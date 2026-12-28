import test from 'node:test';
import assert from 'node:assert/strict';
import { AGENDA_DAYS, AGENDA_SLOTS, createAgendaPlan } from '../assets/js/features/agenda-plan.js';
import { agendaMarkup, createAgendaView } from '../assets/js/features/agenda-view.js';
import { calendarEvents, monthHtml, sessionOverview, sessionsHtml } from '../assets/js/features/agenda-sessions-view.js';
import { planningGroups, planningHtml, planningRail, draftActions } from '../assets/js/features/agenda-planning-view.js';
import { agendaAccounts, agendaAvailabilityByAccount, withReminder, pollReminders, withPollReminder, invitationNote } from '../assets/js/shared/campaign-session.js';

const today = new Date(2026, 11, 21, 12);
const alias = id => id === 'old' ? 'a' : id;
const members = [{uid:'a',nom:'Lune',aliases:['old']}, {uid:'b',nom:'Feu'}, {uid:'c',nom:'Vent'}];
const groups = [
  {id:'g1',titre:'Les Veilleurs',missionId:'m1',mission:'L’Abbaye <engloutie>',cover:'/a.jpg',members},
  {id:'g2',titre:'Les Passeurs',members},
  {id:'g3',titre:'Les Dragons',members},
];
const date = n => '2026-12-' + n;
const fixed = {questId:'g1',date:date(22),slot:'s',time:'20:15',participantUids:['a','old','b']};
const poll = {questId:'g3',date:date(23),slot:'s',status:'proposed',participantUids:['a','b','c']};
const other = {...poll,date:date(26)};
const docs = {
  a:{slots:{[date(22)]:{s:'ok'},[date(23)]:{s:'ok'},[date(26)]:{s:'maybe'}}},
  b:{slots:{[date(23)]:{s:'no'},[date(26)]:{s:'ok'}}},
  c:{recurring:{wed:{s:'ok'},sat:{s:'ok'}}},
};
function model({role='mj',player='a',sessions=[other,poll,fixed],activeGroups=groups,availabilities=docs}={}) {
  const l = createAgendaPlan({today,activeGroups,sessions,gmUid:'gm',identityKey:alias,
    resolveAvailability:id => availabilities[alias(id)],pseudo:id => 'Pseudo <' + alias(id) + '>'});
  const v = createAgendaView(l,{player,mj:'gm',days:AGENDA_DAYS,slots:AGENDA_SLOTS},
    {role,focus:'g3',mode:'plan',answers:new Map()});
  return { l, v };
}

test('séances : une image réelle, des invités uniques et aucune image forcée pour une mission sans visuel', () => {
  const {l,v} = model();
  const data = sessionOverview(l, {}, {uid:'gm',isAdmin:true});
  const html = agendaMarkup(sessionsHtml(data,l,v,true));
  assert.equal(data.people.length,2);
  assert.match(html,/3 personnages dans le groupe · 1 non invité/);
  assert.match(html,/sur 2 invités/);
  assert.match(html,/ag-v2-billboard theme-night/);
  assert.match(html,/<img src="\/a.jpg" data-cover/);
  assert.match(html,/L’Abbaye &lt;engloutie&gt;/);
  assert.match(html,/20 h 15/);
  assert.match(html,/Relancer Pseudo &lt;b&gt;/);
  assert.doesNotMatch(html,/Pseudo &lt;c&gt;/);
  const bare = model({sessions:[{...fixed,questId:'g2'}]});
  const plain = sessionsHtml(sessionOverview(bare.l, {}, {uid:'gm',isAdmin:true}),bare.l,bare.v,true);
  assert.doesNotMatch(plain,/data-cover|theme-night/);
});

test('présences : un compte pour deux personnages, aucun double compte des alias', () => {
  const same = (a,b) => alias(a) === alias(b);
  const invited = [{uid:'a'}];
  assert.equal(invitationNote([{uid:'a'},{uid:'old'}],invited,same),'');
  const cast = [{uid:'old',characterId:'x'},{uid:'a',charId:'y'},{uid:'a',charId:'x'}];
  assert.match(invitationNote(cast,invited,same),/2 personnages.*Une réponse par joueur/);
  assert.match(invitationNote([{charId:'x'}],invited,same),/1 sans compte lié.*1 invité hors groupe/);
});

test('séances et planification : réserver la couverture de la mission sans agrandir la miniature', () => {
  const group = {...groups[0],cover:'',coverId:'m1'};
  const {l,v} = model({activeGroups:[group],sessions:[fixed]});
  v.U.focus = group.id;
  const sessions = agendaMarkup(sessionsHtml(sessionOverview(l, {}, {uid:'gm',isAdmin:true}),l,v,true));
  const planning = agendaMarkup(planningHtml(planningGroups(l),l,v,true));
  assert.match(sessions,/ag-v2-billboard theme-night/);
  assert.equal(sessions.match(/<img data-cover="m1"/g)?.length,1);
  assert.equal(planning.match(/<img data-cover="m1"/g)?.length,2);
  assert.doesNotMatch(sessions + planning,/<img [^>]*data-cover="m1"[^>]*src=/);
});

test('planification : votes explicites, ordre du rail et sélection d’une date sans conflit', () => {
  const {l,v} = model();
  const list = planningGroups(l);
  assert.deepEqual(list.map(t=>t.g.id),['g3','g2','g1']);
  const p = list[0].poll;
  assert.deepEqual(p.pending.map(m=>m.uid),['c']);
  assert.deepEqual(p.opts.map(o=>o.yes),[1,1]);
  assert.equal(p.best.p.date,date(26));
  assert.match(planningRail(list,v,true),/2 réponses sur 3/);
  assert.match(planningHtml(list,l,v,true),/Samedi 26 décembre · 20 h 30/);
  v.U.option = l.keyOf(poll);
  const conflict = planningHtml(list,l,v,true);
  assert.match(conflict,/Examiner le conflit/);
  assert.doesNotMatch(conflict,/data-a="confirm"/);
});

test('sondage partiel : ne pas relancer un joueur qui a répondu à toutes ses invitations', () => {
  const {l,v} = model({sessions:[poll,{...other,participantUids:['c']}]});
  const p = l.poll(groups[2]);
  assert.deepEqual(p.answered.map(m=>m.uid),['a','b']);
  assert.deepEqual(p.opts.map(o=>o.n),[3,1]);
  assert.match(planningHtml(planningGroups(l),l,v,true),/Non invité/);
  const own = model({role:'player',sessions:[poll,{...other,participantUids:['c']}]});
  assert.doesNotMatch(own.v.playerHtml(),/26 déc/);
});

test('invitation directe au sondage : le MJ voit la réponse et ne relance pas les alias', () => {
  const activeGroups = [{ ...groups[2], members:[members[2]] }];
  const invite = { ...poll, participantUids:['a','old','b','c'] };
  const { l,v } = model({sessions:[invite], activeGroups, role:'player'});
  const p = l.poll(activeGroups[0]);
  assert.deepEqual(p.answered.map(m => m.uid), ['a','b']);
  assert.deepEqual(p.pending.map(m => m.uid), ['c']);
  assert.equal(p.opts[0].n,3);
  assert.equal(p.opts[0].yes,1);
  assert.equal(p.opts[0].c.no,1);
  assert.match(v.playerHtml(),/23 déc/);
  assert.equal(l.confirmProp(l.keyOf(invite)),null);
});

test('relances : un seul vote par personne après rattachement, sans e-mail ni double réponse', () => {
  const accounts = agendaAccounts({
    players: ['a','b','c','d'], admins:['gm'],
    memberProfiles: { a:{previousUids:['old']}, c:{uidAliases:['old-c']} },
    accountRelinks: { 'old-b':'b', 'old-c':'c' },
  });
  const answers = agendaAvailabilityByAccount([
    {uid:'old',slots:{[date(23)]:{s:'ok'}}},
    {uid:'b',slots:{[date(23)]:{s:'no'}},updatedAt:{toMillis:()=>20}},
    {uid:'old-b',slots:{[date(23)]:{s:'ok'}},updatedAt:10},
    {uid:'old-c',recurring:{wed:{s:'ok'}}},
  ],accounts);
  const g = { id:'g3', members:['a','b','c','d'].map(uid=>({uid})) };
  const l = createAgendaPlan({ today, activeGroups:[g], gmUid:'gm', identityKey:accounts.owner,
    sessions:[{ ...poll, participantUids:['old','a','old-b','old-c','d'] }],
    resolveAvailability:id => answers.get(accounts.owner(id)),
  });
  const p = l.poll(g);
  assert.equal(p.opts[0].n,4);
  assert.equal(p.opts[0].yes,1);
  assert.equal(p.opts[0].c.no,1);
  assert.deepEqual(p.answered.map(m=>m.uid),['a','b']);
  assert.deepEqual(p.pending.map(m=>m.uid),['c','d']);
  assert.deepEqual(accounts.aliases('old-c'),['c','old-c']);
  assert.equal(l.visibleTo(l.ST.sessions[0],'b'),true);
});

test('anciens identifiants : aucune fusion ambiguë, priorité au compte actif à date égale', () => {
  const accounts = agendaAccounts({
    players:['a','b'],
    memberProfiles: { a:{pseudo:'Même nom',previousUids:['b','partagé']}, b:{pseudo:'Même nom',uidAliases:['partagé']} },
    accountRelinks: { a:'b',b:'a',inconnu:'absent' },
  }, 'a', {previousUids:['old']});
  assert.equal(accounts.owner('partagé'),'partagé');
  assert.equal(accounts.owner('inconnu'),'inconnu');
  assert.equal(accounts.owner('a'),'a');
  assert.equal(accounts.owner('b'),'b');
  const old = {id:'old',slots:{[date(22)]:{s:'ok'}},updatedAt:12};
  const current = {id:'a',slots:{},updatedAt:12};
  for (const pair of [[current,old],[old,current]]) {
    const latest = agendaAvailabilityByAccount(pair,accounts);
    assert.equal(latest.size,1);
    assert.equal(latest.get('a'),current);
  }
});

test('déplacer du mardi au jeudi : ni le vote du mardi ni la semaine type ne confirment le jeudi', () => {
  const availabilities = {
    a:{slots:{[date(22)]:{s:'ok'}},recurring:{thu:{s:'ok'}}},
    b:{slots:{[date(22)]:{s:'ok'}}},
  };
  const {l}=model({sessions:[fixed],availabilities});
  const overview=()=>sessionOverview(l,{}, {uid:'gm',isAdmin:true});
  assert.deepEqual(overview().pending,[]);
  assert.equal(l.moveSess(l.keyOf(fixed),date(24),'s').ok,true);
  const moved=overview();
  assert.equal(moved.session.date,date(24));
  assert.deepEqual(moved.pending.map(m=>m.uid),['a','b']);
  const sent=withReminder(l.ST,moved.session,moved.pending.map(m=>m.uid),date(21),100000);
  assert.deepEqual(sent.reminders,[{key:l.keyOf(moved.session),recipients:['a','b'],at:100000}]);
  assert.equal(l.slotState('a',date(22),'s'),'ok');
});

test('calendrier : plusieurs séances par jour, distinction passé / proposition et confidentialité', () => {
  const past = {...fixed,date:date(18)};
  const hidden = {...poll,date:date(22),slot:'a',participantUids:['c']};
  const sessions = [fixed,past,hidden,{...other,date:date(20)}];
  const {l,v} = model({sessions});
  const grid = calendarEvents(l,v,today);
  assert.equal(grid.chosen.date,date(22));
  assert.deepEqual(grid.days[21].sessions.map(x=>x.slot),['a','s']);
  const html = monthHtml(grid,sessionOverview(l,{}, {uid:'gm',isAdmin:true}),l,v,true);
  for(const name of ['past','poll','fixed']) assert.match(html,new RegExp('class="event" data-kind="'+name+'"'));
  assert.doesNotMatch(html,/20 décembre/);
  const key = l.keyOf(hidden);
  v.U.monthKey = key;
  const proposal = sessionOverview(l,{}, {uid:'gm',isAdmin:true,calendar:true,selected:key});
  const detail = monthHtml(calendarEvents(l,v,today),proposal,l,v,true);
  assert.ok(detail.includes(`data-a="poll-open" data-g="${hidden.questId}" data-key="${key}"`));
  const own = model({role:'player',sessions});
  own.v.U.monthKey = l.keyOf(hidden);
  const playerGrid = calendarEvents(own.l,own.v,today);
  assert.equal(playerGrid.chosen.questId,'g1');
  const data = sessionOverview(own.l,{}, {uid:'a',selected:l.keyOf(hidden),calendar:true});
  assert.equal(data.session.questId,'g1');
  const personal = monthHtml(playerGrid,data,own.l,own.v,true);
  assert.doesNotMatch(personal,/Dragons|data-a="reminder"|data-a="move-start"/);
  assert.match(personal,/data-a="attendance"/);
  const empty = calendarEvents(l,v,new Date(2027,0,1));
  assert.match(monthHtml(empty,data,l,v,true),/Aucune séance ce mois-ci/);
  assert.doesNotMatch(monthHtml(empty,data,l,v,true),/Veilleurs/);
});

test('proposition et séance fixée : relances distinctes, dédoublonnées et invalidées si le sondage disparaît', () => {
  const doc = {sessions:[poll,other,fixed],metadata:'intact'};
  const now = 145000, day = date(21);
  const sent = withPollReminder(doc,'g3',['c','c'],day,now);
  assert.equal(sent.metadata,'intact');
  assert.deepEqual(sent.reminders[0].recipients,['c']);
  assert.equal(withPollReminder(sent,'g3',['c'],day,now+200),null);
  const again = withReminder(sent,fixed,['b'],day,now+500);
  assert.equal(again.reminders.length,2);
  assert.equal(withPollReminder(doc,'g1',['a'],day,now),null);
  const closed = {...again,sessions:[fixed]};
  assert.equal(pollReminders(closed,day).size,0);
  assert.equal(withReminder(closed,fixed,['b'],day,now+62000).reminders.length,1);
});

test('création : créneau déjà pris, en conflit et série hebdomadaire', () => {
  const {l,v} = model();
  v.U.draft = {date:date(22),slot:'s',time:'20:30',repeat:0};
  assert.match(draftActions(l,v,groups[0],true),/déjà fixé/);
  assert.match(draftActions(l,v,groups[1],true),/Examiner le conflit/);
  Object.assign(v.U.draft,{date:date(24),repeat:7});
  const html = draftActions(l,v,groups[1],true);
  assert.match(html,/Programmer la série/);
  assert.doesNotMatch(html,/Ajouter au sondage/);
});

test('une indisponibilité ne bloque pas la confirmation d’une date à laquelle le joueur n’est pas invité', () => {
  const part = {...poll,participantUids:['a','c']};
  const {l}=model({sessions:[part,other]});
  const p=l.poll(groups[2]);
  assert.equal(p.opts[0].c.no,0);
  assert.equal(p.opts[0].c.n,2);
  assert.equal(l.confirmProp(l.keyOf(part)),1);
  assert.deepEqual(l.byKey(l.keyOf(part)).participantUids,['a','c']);
  assert.deepEqual(l.status(groups[2]).warns,[]);
});
