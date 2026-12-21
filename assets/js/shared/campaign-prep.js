// Préparation personnelle du MJ : même emplacement que l'accueil, jamais de
// contenu privé dans l'URL, la session réseau de la table ou la fiche partagée.
import { lsJson } from './local-storage.js';
import { sessionKey } from './campaign-session.js';
import { agendaSessionTime } from './agenda-sessions.js';

const defaults = ['Vérifier la scène de départ', 'Préparer le butin', 'Vérifier les présences'];
export const prepScope = (adventure, uid) => `grimorium:desk:${adventure}:${uid}:`;
export const prepKey = (group, session) => 'prep:' + (session ? sessionKey(session) : group?.id || 'general');
const dateFmt = new Intl.DateTimeFormat('fr-FR', { day:'numeric', month:'short', year:'numeric' });

export function prepChoice({group, session}) {
  const name = group?.title || session?.questTitle || (session ? 'Séance sans groupe' : 'Notes libres');
  const date = session?.date && new Date(session.date + 'T12:00:00');
  const when = date && Number.isFinite(date.getTime()) ? [dateFmt.format(date), agendaSessionTime(session)].filter(Boolean).join(' · ') : '';
  return { key:prepKey(group, session), name, when };
}

export function readPrep(scope, key) {
  const item = lsJson.get(scope + key, null);
  const tasks = Array.isArray(item?.tasks)
    ? item.tasks.filter(t => typeof t?.text === 'string').map(t => ({ text:t.text, done:!!t.done }))
    : defaults.map(text => ({ text, done:false }));
  return {
    note:typeof item?.note === 'string' ? item.note : '', tasks,
    scene:item?.scene?.id ? item.scene : null,
  };
}

// Une édition ne réécrit pas les autres champs depuis une ancienne copie en
// mémoire (ex. : la note sur l'accueil pendant une coche depuis la table).
export function updatePrep(scope, choice, change) {
  const { key, name, when } = choice;
  const item = readPrep(scope, key);
  if (change.type === 'note') item.note = change.text;
  else if (change.type === 'copy') {
    const [group, date] = key.split('|');
    const prior = change.source;
    if (!date || group === 'prep:' || !prior || group !== prior.split('|')[0] ||
        lsJson.get(scope + key) || !lsJson.get(scope + prior)) return { ok:false, stale:true, item };
    Object.assign(item, readPrep(scope, prior));
  }
  else if (change.type === 'scene') item.scene = change.scene;
  else if (change.type === 'add') {
    const text = change.text.trim().slice(0, 100);
    if (!text) return { ok:false, item };
    item.tasks.push({ text, done:false });
  } else if (change.type === 'task' || change.type === 'remove') {
    const task = item.tasks[change.index];
    if (!task || task.text !== change.text) return { ok:false, stale:true, item };
    if (change.type === 'remove') item.tasks.splice(change.index, 1);
    else task.done = change.done;
  } else return { ok:false, item };
  const ok = lsJson.set(scope + key, { ...item, name, when, editedAt:Date.now() });
  return { ok, item };
}

// Le contexte reste dans cet onglet : deux tables ouvertes ne se disputent
// pas le groupe sélectionné. Ne transmettre que des libellés, jamais la note.
let context;
const reference = ({key, name, when}) => ({ key, name, when });
export function rememberPrep(scope, choice, choices) {
  const current = reference(choice);
  const list = choices ? choices.map(reference) : (context?.scope === scope ? context.list : []);
  context = { scope, current, list };
  try { sessionStorage.setItem(scope + 'table', JSON.stringify({ current, list })); }
  catch { /* La sélection en mémoire reste disponible dans cet onglet. */ }
}

function storedContext(scope) {
  const valid = ref => typeof ref?.key === 'string' && ref.key.startsWith('prep:') && typeof ref.name === 'string';
  try {
    const data = JSON.parse(sessionStorage.getItem(scope + 'table'));
    if (valid(data?.current)) {
      context = { scope, current:data.current, list:Array.isArray(data.list) ? data.list.filter(valid) : [] };
      return context;
    }
  } catch { /* Stockage bloqué ou sélection obsolète. */ }
  return null;
}

// Lors d'un report on conserve l'ancienne préparation à sa date. L'ouvrir
// reste une action volontaire : deux séances d'un groupe ont chacune leur note.
export function prepMenu(scope) {
  const cached = context?.scope === scope ? context : storedContext(scope);
  const free = prepChoice({});
  const current = cached?.current || free;
  const choices = new Map([current, ...(cached?.list || []), free].map(c => [c.key, c]));
  const groups = new Map([...choices.values()].map(c => [c.key.split('|')[0], c.name]));
  const saved = storedPreps(scope, choices, '', groups);
  return { current, choices:[...choices.values()], saved };
}

function storedPreps(scope, choices, groupKey = '', groups = null) {
  const saved = [];
  try {
    const prefix = scope + 'prep:';
    for (let i = 0; i < localStorage.length; i++) {
      const full = localStorage.key(i);
      if (!full?.startsWith(prefix)) continue;
      const key = full.slice(scope.length);
      if (choices.has(key) || (groupKey && key.split('|')[0] !== groupKey)) continue;
      const item = lsJson.get(full);
      if (!item) continue;
      const [id, date, slot] = key.slice(5).split('|');
      const group = { id, title:groups?.get('prep:' + id) || item.name || item.scene?.name || 'Préparation sans titre' };
      const choice = prepChoice({group, session:date && {questId:id, date, slot}});
      saved.push({ key, name:choice.name, when:item.when || choice.when, editedAt:item.editedAt || 0 });
    }
  } catch { /* Pas de stockage : la liste de l'accueil suffit. */ }
  saved.sort((a, b) => b.editedAt - a.editedAt);
  return saved;
}

// Une date non encore préparée peut reprendre le travail fait avant la
// planification ou le report. Ne pas proposer une autre séance à venir.
export function previousPrep(scope, group, session, sessions) {
  if (!group?.id || group.id !== session?.questId || lsJson.get(scope + prepKey(group, session))) return null;
  const planned = new Set(sessions.map(s => prepKey(null, s)));
  return storedPreps(scope, planned, prepKey(group))[0] || null;
}
