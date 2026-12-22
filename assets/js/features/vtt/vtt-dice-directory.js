// Index de présentation uniquement. Les jets proposés (et leurs bonus) viennent
// toujours de l'inspecteur, y compris les caractéristiques configurées par le MJ.
import { STAT_META, statShort } from '../../shared/char-stats.js';
import { foldText } from '../../shared/html.js';
import { groupRollChoices } from './vtt-checks.js';

const metadata = new Map(STAT_META.map(stat => [statShort(stat.key).toUpperCase(), stat]));
const physical = ['FOR', 'DEX', 'CON'];
const mental = ['INT', 'SAG', 'CHA'];
const byName = new Intl.Collator('fr', { sensitivity:'base', numeric:true }).compare;
const compare = (a, b) => byName(a.name, b.name);

export function diceDirectory(abilities = [], skills = [], order = 'stat', query = '') {
  const { shortcuts, other } = groupRollChoices(abilities, skills);
  const groups = new Map();
  const groupFor = stat => {
    const key = metadata.has(stat) ? stat : '';
    if (!groups.has(key)) {
      const meta = metadata.get(key);
      groups.set(key, {
        stat:key, label:meta?.label || 'Autres', color:meta?.color || 'var(--text-muted)',
        direct:null, rows:[],
      });
    }
    return groups.get(key);
  };
  for (const ability of shortcuts) groupFor(ability.stat).direct = ability;
  for (const skill of other) {
    const group = groupFor(skill.stat);
    // Un MJ ou une créature sans fiche n'a pas de caractéristiques brutes :
    // seul un véritable test du catalogue peut alors rendre le titre cliquable.
    if (!group.direct && group.stat && foldText(skill.name) === foldText(group.label)) {
      group.direct = skill;
    } else group.rows.push(skill);
  }

  const search = foldText(query).trim();
  if (search || order !== 'stat') {
    const terms = search.split(/\s+/);
    const matches = [...shortcuts, ...other].filter(row => {
      const field = foldText([row.name, row.stat, metadata.get(row.stat)?.label].join(' '));
      return terms.every(term => field.includes(term));
    });
    const rank = item => {
      const name = foldText(item.name);
      return name === search ? 0 : name.startsWith(search) ? 1 : name.includes(search) ? 2 : 3;
    };
    matches.sort((a, b) => (search && rank(a) - rank(b))
      || (order === 'bonus' && b.totalModifier - a.totalModifier) || compare(a, b));
    return { matches, columns:null };
  }

  for (const group of groups.values()) group.rows.sort(compare);
  const column = keys => keys.map(k => groups.get(k)).filter(Boolean);
  const left = column(physical), right = column(mental);
  const height = col => col.reduce((n, family) => n + 1 + family.rows.length, 0);
  // Repères fixes du répertoire. Ne déplacer une famille complète que si le
  // catalogue laisserait au moins quatre lignes vides sur le côté le plus court.
  if (groups.has('')) (height(left) <= height(right) ? left : right).push(groups.get(''));
  const [short, tall] = height(left) <= height(right) ? [left, right] : [right, left];
  const gap = height(tall) - height(short);
  if (tall.length > 1 && gap >= 4 && tall.at(-1).rows.length + 1 < gap) {
    const last = tall.pop();
    short.splice(short.at(-1)?.stat === '' ? short.length - 1 : short.length, 0, last);
  }
  return { matches:null, columns:[left, right].filter(col => col.length) };
}
