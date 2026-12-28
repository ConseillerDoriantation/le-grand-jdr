// Carnet privé de la régie, comme les rencontres : ni les seuils ni les
// indications de scénario ne figurent dans les documents lisibles des joueurs.
import { lsJson } from '../../shared/local-storage.js';
import { randomId } from '../../shared/ids.js';
import { showNotif } from '../../shared/notifications.js';
import { EVENT_LIMIT, pendingEvents, scenarioForCopy, actionIssue, triggerIssue } from './vtt-event-rules.js';

export function eventKey({adventure, uid, pageId, instance}) {
  return 'grimorium:events:' + JSON.stringify([adventure,uid,pageId,instance || '']);
}

export function readEvents(key) {
  const values = lsJson.get(key,[]);
  return Array.isArray(values) ? values.filter(r => r?.trigger && r?.action && r.id).slice(0,EVENT_LIMIT) : [];
}

export function copySceneEvents({adventure,uid,sourceId,pageId,instance,refs}) {
  const original = readEvents(eventKey({adventure,uid,pageId:sourceId}));
  if (!original.length) return;
  const key = eventKey({adventure,uid,pageId,instance});
  if (!lsJson.set(key,scenarioForCopy(original,refs,randomId))) {
    showNotif('Scène créée, mais les événements privés n’ont pas pu être copiés sur cet appareil.', 'warning');
  }
}

function sameRules(a,b) { return JSON.stringify(a) === JSON.stringify(b); }

export function initSceneEvents({ context, board, apply, place }) {
  let key = '', rules = [], positions = null, editor = null, running = false, disposed = false, live = false;
  const badge = document.getElementById('vtt-event-pending');
  function repaint() {
    const count = rules.filter(r => r.status === 'pending').length;
    if (badge) {
      badge.hidden = !live || !count;
      badge.textContent = count + (count > 1 ? ' événements' : ' événement');
      badge.title = 'Décisions en attente · MJ uniquement';
    }
    editor?.refresh();
  }
  function focus() {
    const ctx = !disposed && context();
    const next = ctx ? eventKey(ctx) : '';
    if (next !== key) {
      key = next;
      live = !!ctx?.live;
      positions = null;
      rules = key ? readEvents(key) : [];
      editor?.dismiss();
      editor = null;
      repaint();
    } else if (live !== !!ctx?.live) {
      live = !!ctx?.live;
      positions = null;
      repaint();
    }
    return ctx;
  }
  function persist(next) {
    if (!key || !sameRules(readEvents(key),rules)) {
      rules = key ? readEvents(key) : [];
      showNotif('Événements modifiés dans un autre onglet. Vérifie la liste.', 'warning');
      repaint();
      return false;
    }
    if (!lsJson.set(key,next)) {
      showNotif('Le navigateur n’a pas pu enregistrer les événements privés.', 'warning');
      return false;
    }
    rules = next;
    repaint();
    return true;
  }
  // Appelé sur les instantanés déjà confirmés de la table. Aucune boucle ni
  // écoute de données supplémentaire, et aucun parcours des pions sans règle.
  function update() {
    const ctx = focus();
    if (!ctx?.live || !rules.some(r => r.status === 'armed')) {
      positions = null;
      return;
    }
    if (!ctx.ready || running) return;
    const state = board(rules.filter(r => r.status === 'armed').map(r => r.trigger));
    const next = pendingEvents(rules,{...state,before:positions});
    positions = state.after;
    if (next !== rules) persist(next);
  }
  function reload(e) {
    if (key && e.key === key) {
      rules = readEvents(key);
      repaint();
      update();
    }
  }
  window.addEventListener('storage',reload);

  async function open(draft = null) {
    if (!focus()) return;
    const localKey = key;
    const {openEventsEditor} = await import('./vtt-event-editor.js');
    const current = () => !!focus() && localKey === key;
    if (!current()) return;
    const replace = (old, next) => {
      if (!current() || running || (old && !rules.includes(old))) return false;
      if (!old && rules.length >= EVENT_LIMIT) {
        showNotif(`Maximum ${EVENT_LIMIT} événements par scène.`,'warning');
        return false;
      }
      const saved = persist(old ? rules.flatMap(r => r !== old ? [r] : next ? [next] : []) : [...rules,next]);
      if (saved) update();
      return saved;
    };
    const decide = async rule => {
      if (!current() || running || !rules.includes(rule) || rule.status !== 'pending') return false;
      const ctx = context();
      if (!ctx.live || !ctx.ready) throw new Error('Partage cette scène et attends sa synchronisation avant de valider.');
      const issue = actionIssue(rule.action,board());
      if (issue) throw new Error(issue);
      const valid = () => current() && context().live && rules.includes(rule) && sameRules(readEvents(key),rules);
      if (!valid()) throw new Error('La liste a changé. Vérifie cet événement.');
      running = true;
      try {
        await apply(rule,valid);
        if (!current()) return false;
        return persist(rules.map(r => r === rule ? {...r,status:'applied'} : r));
      } finally {
        running = false;
        update();
      }
    };
    editor = openEventsEditor({
      current, board, draft, list:() => rules, replace, decide,
      issue:rule => triggerIssue(rule.trigger,board()) || actionIssue(rule.action,board()),
      pick:(data,field) => place(data[field].zone, zone => {
        if (current()) open({...data,[field]:{...data[field],zone}});
      }),
    });
  }
  return {
    open, update,
    disconnect() { positions = null; },
    stop() {
      disposed = true;
      window.removeEventListener('storage',reload);
      focus();
    },
  };
}
