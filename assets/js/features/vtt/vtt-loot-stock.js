// Modifier uniquement les lignes demandées sur le stock relu par la
// transaction. Le journal, les votes et les ajouts concurrents restent intacts.
import { randomId } from '../../shared/ids.js';

const key = row => row.kind === 'gold' ? 'amount' : 'qty';
const units = row => Math.max(0, Math.floor(Number(row[key(row)]) || 0));

export function depositLoot(current, zone, entries) {
  const rows = (current?.[zone] || []).map(row => ({...row}));
  for (const entry of entries) {
    const field = key(entry);
    const match = rows.find(row => entry.kind === 'gold'
      ? row.kind === 'gold'
      : entry.itemId && row.itemId === entry.itemId && !row.vote);
    if (match) match[field] = units(match) + units(entry);
    else {
      const copy = { ...entry, id:randomId(), [field]:units(entry) };
      delete copy.vote;
      rows.push(copy);
    }
  }
  return { ...current, [zone]:rows };
}

// « Tout » = au plus ce qui était affiché au clic : ne jamais révéler
// l'objet que le co-MJ vient de déposer en réserve entre-temps.
export function moveLoot(current, from, requests) {
  const to = from === 'stash' ? 'loot' : 'stash';
  const keep = [], moved = [];
  for (const row of current?.[from] || []) {
    const asked = requests.get(row.id);
    const amount = Math.min(units(row), Math.max(0,Math.floor(asked || 0)));
    if (!amount || row.vote?.open) {
      keep.push(row);
      continue;
    }
    const field = key(row);
    moved.push({ ...row, [field]:amount });
    if (units(row) > amount) keep.push({ ...row, [field]:units(row) - amount });
  }
  if (!moved.length) return null;
  return depositLoot({ ...current, [from]:keep },to,moved);
}

// Une correction absolue (ou une suppression) n'est plus valable si le
// nombre a changé pendant la saisie. Ne pas recréer une pile déjà prise.
export function reviseLoot(current, zone, expected, replacement) {
  const rows = current?.[zone] || [];
  const row = rows.find(item => item.id === expected?.id);
  if (!row || row.vote?.open || key(row) !== key(expected)
      || row.itemId !== expected.itemId || units(row) !== units(expected)) return null;
  const next = rows.filter(item => item !== row);
  if (replacement && units(replacement) > 0) {
    next.splice(rows.indexOf(row),0,{ ...row, [key(row)]:units(replacement) });
  }
  return { ...current, [zone]:next };
}

export function changeLootVote(current, id, open) {
  const rows = current?.loot || [];
  const row = rows.find(item => item.id === id);
  if (!row || units(row) < 1 || !!row.vote?.open === open) return null;
  const updated = { ...row };
  if (open) updated.vote = {open:true};
  else delete updated.vote;
  const voteClaims = Object.fromEntries(Object.entries(current.voteClaims || {})
    .filter(([name]) => !name.startsWith(id+'__')));
  return { ...current, loot:rows.map(item => item === row ? updated : item), voteClaims };
}
