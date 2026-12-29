// Les étapes validées sont la seule source du score. Au plus 12 + 8 - 1
// étapes par défi ; pas de compteur parallèle ni de liste de jets infinie.
import { tableCheck } from './vtt-checks.js';
import { plural } from '../../shared/html.js';
import { decorActor } from './vtt-decor.js';
import { hasTokenControl, resolveTokenCharacter } from './vtt-token-control.js';

const between = (n,max) => Number.isInteger(n) && n >= 1 && n <= max;
const refId = s => typeof s === 'string' && s.length > 0 && !s.includes('/');
const clean = (s,max) => typeof s === 'string' ? s.trim().slice(0,max) : '';

export function newChallenge({id,title,goal=4,limit=3,dd=11}) {
  const name = clean(title,80);
  if (!name || !clean(id,100) || !between(goal,12) || !between(limit,8) || !between(dd,30)) return null;
  return {id,title:name,goal,limit,dd,revision:0,steps:[]};
}

export function challengeScore(c) {
  if (!c || !between(c.goal,12) || !between(c.limit,8) || !between(c.dd,30) ||
      !clean(c.id,100) || !clean(c.title,80) || !Array.isArray(c.steps) || c.steps.length >= c.goal + c.limit ||
      !Number.isSafeInteger(c.revision) || c.revision < 0) return null;
  let wins = 0, losses = 0;
  for (const step of c.steps) {
    if (typeof step?.pass !== 'boolean' || wins === c.goal || losses === c.limit) return null;
    if (step.pass) wins++;
    else losses++;
  }
  return {wins,losses,result:wins === c.goal ? 'Réussi' : losses === c.limit ? 'Échoué' : ''};
}

export function challengeTicket(page) {
  return {id:page.challenge.id, pageId:page.id, instance:page.sceneVersion?.instance || ''};
}

export function challengeRoll(page, msg, skills) {
  const c = page?.challenge;
  const tag = msg?.challengeAttempt;
  if (!tag || !c || tag.id !== c.id || tag.pageId !== page.id || tag.instance !== (page.sceneVersion?.instance || '') ||
      !refId(msg.id) || !refId(msg.authorId) || !refId(msg.tokenId) || msg._optimistic || msg.actionUndone || msg.gmOnly || msg.simulated ||
      msg.challengeDecision || msg.decorRequest || msg.checkId || msg.type !== 'roll' || msg.rollKind !== 'skill' ||
      !between(msg.rollRaw,20) || !Number.isSafeInteger(msg.rollResult) || !challengeScore(c) ||
      c.steps.some(s => s.logId === msg.id)) return null;
  const skill = tableCheck({name:msg.rollSkill,stat:msg.rollStat},skills);
  if (!skill) return null;
  const pass = msg.rollRaw === 20 || (msg.rollRaw !== 1 && msg.rollResult >= c.dd);
  return {pass,logId:msg.id,name:clean(msg.characterName,60) || 'Personnage',skill:skill.name,
    total:msg.rollResult,natural:msg.rollRaw};
}

export function canContribute(actor, page, uid, characters, dims) {
  return decorActor(actor,page,dims) && hasTokenControl(actor,uid,resolveTokenCharacter(actor,characters));
}

// Le journal n’écoute que les derniers messages. Un échange de RP fourni
// ne doit pas chasser une proposition déjà reçue par le MJ. On ne garde
// ni portraits ni messages privés ; le verdict relit toujours le document.
export function challengeInbox() {
  const pending = new Map();
  return {
    forget:id => pending.delete(id),
    review(page,logs,skills) {
      if (!page?.challenge) return [];
      const challenge = JSON.stringify(challengeTicket(page));
      for (const msg of logs) {
        if (!msg.challengeAttempt || !msg.id) continue;
        if (msg.challengeDecision || msg.actionUndone) {
          pending.delete(msg.id);
          continue;
        }
        const step = challengeRoll(page,msg,skills);
        if (!step) continue;
        const {id,tokenId,authorId,characterId} = msg;
        pending.set(id,{challenge,step,msg:{id,tokenId,authorId,characterId}});
      }
      while (pending.size > 60) pending.delete(pending.keys().next().value);
      return [...pending.values()].filter(item => item.challenge === challenge &&
        !page.challenge.steps.some(s => s.logId === item.step.logId));
    },
  };
}

export function validContributor(msg, actor, page, characters, dims) {
  return !!actor?.id && actor.id === msg?.tokenId && (msg.characterId || null) === (actor.characterId || null)
    && canContribute(actor,page,msg.authorId,characters,dims);
}

// Ne prendre comme étape de dé que le résultat recalculé à partir du journal.
// Le refus clôt la demande sans modifier le score ni le numéro de révision.
export function changeChallenge(c, action, roll) {
  const score = challengeScore(c);
  if (!score) return null;
  const steps = [...c.steps];
  let decision;
  if (action.kind === 'undo') {
    if (!steps.length) return null;
    if (steps.pop().logId) decision = 'Point retiré';
  } else {
    if (score.result) return null;
    if (action.kind === 'manual' && typeof action.pass === 'boolean') {
      steps.push({pass:action.pass,note:clean(action.note,120)});
    } else if (roll && action.logId === roll.logId && !steps.some(s => s.logId === roll.logId)) {
      if (action.kind === 'ignore') return {next:c,decision:'Non retenu'};
      if (action.kind !== 'count' || typeof roll.pass !== 'boolean') return null;
      steps.push(roll);
      decision = roll.pass ? 'Réussite' : 'Échec';
    } else return null;
  }
  return {next:{...c,revision:c.revision+1,steps},decision};
}

export function challengeSummary(c) {
  const score = challengeScore(c);
  if (!score) return '';
  const {wins,losses,result} = score;
  return `Défi collectif · ${c.title} — ${result || 'Interrompu'} · ${wins}/${plural(c.goal,'réussite')}, ${losses}/${plural(c.limit,'échec')} (DD ${c.dd}).`;
}
