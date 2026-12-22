// Une seule règle pour la préparation du jet, le lancer et le message envoyé.
// La fiche et les états sont relus au moment du jet : aucun résultat n'est
// conservé entre deux lancers. Les bonus de compétence ne touchent pas aux
// jets de caractéristique, même si les deux portent le même nom.
import { foldText } from '../../shared/html.js';
import { normalizeDiceSkills } from '../../shared/dice-skills.js';
import { computeEquipSkillBonus } from '../../shared/char-stats.js';
import { characterSkillRank } from '../../shared/character-talents.js';
import { getArmorSetData } from '../../shared/equipment-utils.js';
import { combineArmorRollMode, getArmorSetRollModeFor } from '../../shared/armor-set-settings.js';

// Depuis des notes privées ou un message public, on ne conserve que l'identité
// exacte d'un test du catalogue local. Aucune formule ni commande reçue n'est exécutée.
export function tableCheck(source, skills) {
  if (typeof source?.name !== 'string' || typeof source.stat !== 'string') return null;
  const name = source.name.trim().toLocaleLowerCase('fr');
  const stat = source.stat.trim().toUpperCase();
  if (!name || name.includes('|') || (stat && !/^(?:FOR|DEX|CON|INT|SAG|CHA)$/.test(stat))) return null;
  const found = normalizeDiceSkills(skills, []).find(s =>
    s.name.toLocaleLowerCase('fr') === name && s.stat === stat);
  if (!found) return null;
  const check = { name: found.name, stat };
  if (Number.isInteger(source.dd) && source.dd >= 1 && source.dd <= 30) check.dd = source.dd;
  return check;
}

export function checkInvitation(source, skills, reveal = false) {
  const check = tableCheck(source, skills);
  if (!check) return null;
  if (reveal !== true) delete check.dd;
  const label = [check.name, check.stat, check.dd && `DD ${check.dd}`].filter(Boolean).join(' · ');
  return { type:'chat', text:`Jet demandé : ${label}`, checkRequest:check };
}

// Dernière réponse publique de chaque pion. La demande n'est jamais réécrite :
// le journal déjà chargé suffit, même avec deux personnages sous le même compte.
export function checkReplies(messages, skills) {
  const requests = new Map();
  for (const msg of messages) {
    if (!msg?.id || msg.gmOnly || msg._optimistic || msg.simulated || msg.actionUndone) continue;
    if (msg.type === 'chat' && msg.checkRequest) {
      const current = checkInvitation(msg.checkRequest, skills, true);
      if (current && current.text === msg.text) requests.set(msg.id, { check:current.checkRequest, players:new Map() });
    } else if (msg.type === 'roll' && msg.checkId && msg.rollKind === 'skill' && Number.isFinite(msg.rollResult)) {
      const request = requests.get(msg.checkId);
      if (!request || msg.rollSkill !== request.check.name || msg.rollStat !== request.check.stat) continue;
      const key = msg.tokenId || msg.characterId || msg.authorId;
      if (key) request.players.set(key, {
        name:msg.characterName || msg.authorName || 'Joueur', total:msg.rollResult, uid:msg.authorId,
      });
    }
  }
  return requests;
}

// Une seule entrée par test. Une compétence MJ portant le nom d'une
// caractéristique conserve son calcul (maîtrise, équipement, armure et stats).
// Une association volontaire à une autre stat reste dans les compétences.
export function groupRollChoices(abilities = [], skills = []) {
  const byName = new Map(skills.map(s => [foldText(s.name).trim(), s]));
  const shortcuts = [];
  const used = new Set();
  for (const ability of abilities) {
    const configured = byName.get(foldText(ability.name).trim());
    if (!configured) {
      shortcuts.push({ ...ability, ability:true });
    } else if (configured.stat === ability.stat) {
      shortcuts.push(configured);
      used.add(configured);
    }
  }
  return { shortcuts, other:skills.filter(s => !used.has(s)) };
}

export function checkModeLabel(mode) {
  return mode === 'advantage' ? 'Avantage' : mode === 'disadvantage' ? 'Désavantage' : 'Normal';
}

export function prepareChecks(character, { mode = 'normal', bonus = 0, statMod, conditionMode } = {}) {
  const armor = character && getArmorSetData(character);
  const stats = new Map();
  return (key, name, ability = false) => {
    if (!stats.has(key)) stats.set(key, {
      mod:statMod?.(key) || 0,
      conditionRollMode:conditionMode?.(key) || '',
    });
    const { mod, conditionRollMode } = stats.get(key);
    const armorRollMode = armor ? getArmorSetRollModeFor(armor, { stat:key, skill:ability ? '' : name }) : '';
    const equipSkillBonus = character && !ability ? computeEquipSkillBonus(character.equipement || {}, name) : 0;
    const rank = ability ? null : characterSkillRank(character, name);
    const level = rank && rank.level !== 'aucun' ? rank.level : null;
    const skillProfBonus = level === 'forme' || level === 'expert' ? 2 : 0;
    const skillMode = level === 'expert' ? 'advantage' : '';
    const effectiveRollMode = [armorRollMode,conditionRollMode,skillMode].reduce(combineArmorRollMode, mode);
    const base = mod + equipSkillBonus + skillProfBonus;
    return {
      mod, base, totalModifier:base + bonus, level, equipSkillBonus, skillProfBonus,
      skillSource:rank?.source || '',
      armorRollMode, conditionRollMode, effectiveRollMode,
    };
  };
}
