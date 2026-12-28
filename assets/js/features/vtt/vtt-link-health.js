// Indicateur silencieux : on observe exclusivement les événements que la
// table reçoit déjà. Aucune requête, sonde périodique ni reconnexion en boucle.
export const LINK_GRACE = {offline:1800, failed:1500, pending:9000, cache:6500, starting:15000};
const titles = {
  session:'Séance', board:'Scène', pawns:'Pions', art:'Dessins', journal:'Journal', reserve:'Personnages',
};
const reasons = {
  failed:'connexion interrompue', pending:'envoi en attente',
  cache:'données locales', starting:'connexion lente',
};

export function linkIssue(items, offlineAt, now) {
  if (offlineAt != null) {
    const wait = offlineAt + LINK_GRACE.offline - now;
    return wait > 0 ? {wait} : {label:'Hors ligne',detail:'Reconnexion automatique. Attends avant de rejouer une action.'};
  }
  let wait=Infinity;
  for (const reason of ['failed','pending','cache','starting']) {
    for (const item of items) {
      if (item.reason !== reason) continue;
      const delay=item.since + LINK_GRACE[reason] - now;
      if (delay > 0) { wait=Math.min(wait,delay); continue; }
      const retry=reason === 'failed' && item.retry;
      return {
        label:titles[item.key]+' · '+reasons[reason],
        detail:retry ? 'Relancer uniquement ce flux, sans quitter la table.'
          : 'Synchronisation automatique. Attends la confirmation sans rejouer ton action.',
        retry:retry || null,
      };
    }
  }
  return Number.isFinite(wait) ? {wait} : {};
}

// Le cycle de vie suit les abonnements (pauses, changement de scène, départ).
// Les références de l'ancien écran ne peuvent pas alerter sur le suivant.
export function createLinkHealth({paint,now=Date.now,later=setTimeout,cancel=clearTimeout}) {
  const streams = new Set();
  let stopped=false, suspended=false, timer=null, offlineAt=null;
  function refresh() {
    cancel(timer);
    timer=null;
    if (stopped || suspended) return;
    const issue=linkIssue(streams,offlineAt,now());
    paint(issue);
    if (issue.wait) timer=later(refresh,issue.wait);
  }
  return {
    add(key,retry) {
      const row={key};
      if (retry) row.retry=()=>{
        if (streams.has(row) && row.reason === 'failed' && !suspended && offlineAt == null) retry();
      };
      streams.add(row);
      return reason=>{
        if (!streams.has(row) || row.reason === reason) return;
        if (reason === 'end') streams.delete(row);
        row.reason=reason;
        row.since=now();
        refresh();
      };
    },
    online(up) {
      offlineAt=up ? null : offlineAt ?? now();
      refresh();
    },
    hide(value) {
      suspended=value;
      if (!value) {
        if (offlineAt != null) offlineAt=now();
        for (const row of streams) if (row.reason !== 'failed') row.since=now();
      }
      refresh();
    },
    stop() {
      stopped=true;
      streams.clear();
      cancel(timer);
      paint({});
    },
  };
}

let active = null;

function snapshotStatus(meta) {
  return meta?.hasPendingWrites ? 'pending' : meta?.fromCache ? 'cache' : 'live';
}

// Les catalogues du MJ ont déjà leur propre cycle d’ouverture et de reprise.
// On ne crée pas une deuxième écoute autour de leur cache partagé.
export function managedLink(key,retry,health=active) {
  if (!health) return null;
  const report=health.add(key,retry);
  report('starting');
  return snap=>report(typeof snap === 'string' ? snap : snapshotStatus(snap?.metadata));
}

// Une erreur terminale Firestore ferme l'écoute. Seule une demande explicite
// reconnecte alors ce flux. Un cache ou une écriture non acquittée n'est PAS
// une erreur terminale : le SDK est déjà en train de reprendre.
export function tableStream(key,connect,next,fail,{metadata=true,health=active}={}) {
  if (!health) return connect(next,fail);
  let stop, attempt=0, failed=false, disposed=false;
  const report=health.add(key,()=>{
    if (!failed || disposed) return;
    start();
  });
  function start() {
    const number=++attempt;
    failed=false;
    stop?.(true);
    report('starting');
    const valid=()=>!disposed && number === attempt && !failed;
    const receive=(snap,...args)=>{
      if (!valid()) return;
      report(snapshotStatus(metadata && snap?.metadata));
      next(snap,...args);
    };
    const error=cause=>{
      if (!valid()) return;
      failed=true;
      report('failed');
      fail?.(cause);
    };
    try { stop=connect(receive,error); }
    catch (cause) { error(cause); }
  }
  start();
  return (...args)=>{
    if (disposed) return;
    disposed=true;
    report('end');
    stop?.(...args);
  };
}

// Une écriture joueur passant par le relais n'apparaît pas forcément dans
// les métadonnées des pions. Observer sa promesse, sans toucher à son résultat.
export function trackRelayWrite(sent) {
  if (!active || !sent?.then) return;
  const status=active.add('pawns');
  status('pending');
  const settled=()=>status('end');
  sent.then(settled,settled);
}

export function startLinkHealth(el) {
  if (!el) return ()=>{};
  const button=el.querySelector('button'), text=el.querySelector('span');
  let previous='', previousRetry;
  const health=active=createLinkHealth({paint({label='',detail='',retry}) {
    if (label === previous && retry === previousRetry) return;
    previous=label; previousRetry=retry;
    el.hidden=!label;
    text.textContent=label;
    text.setAttribute('aria-label',[label,detail].filter(Boolean).join('. '));
    el.title=detail;
    button.hidden=!retry;
    button.onclick=retry || null;
    button.setAttribute('aria-label','Réessayer · '+label);
  }});
  const online=()=>health.online(navigator.onLine !== false);
  const visibility=()=>health.hide(document.hidden);
  window.addEventListener('online',online);
  window.addEventListener('offline',online);
  document.addEventListener('visibilitychange',visibility);
  visibility();
  online();
  return ()=>{
    if (active === health) active=null;
    health.stop();
    window.removeEventListener('online',online);
    window.removeEventListener('offline',online);
    document.removeEventListener('visibilitychange',visibility);
  };
}

// Un premier résultat ne contient que des ajouts. Après une pause ou
// une reconnexion, compléter par les suppressions survenues entre-temps.
// Ne JAMAIS déduire une suppression d'un cache incomplet ou d'un envoi local.
export function restoredScene(snap,entries,includes) {
  if (!snap || snap.metadata?.fromCache || snap.metadata?.hasPendingWrites || !snap.docs) return snap;
  const ids=new Set(snap.docs.map(d=>d.id));
  const changes=snap.docChanges();
  for (const change of changes) if (change.type === 'removed') ids.add(change.doc.id);
  const missing=[];
  for (const [id,entry] of Object.entries(entries)) {
    if (!ids.has(id) && entry?.data && includes(entry.data)) {
      missing.push({type:'removed',doc:{id,data:()=>entry.data}});
    }
  }
  return !missing.length ? snap : {
    docs:snap.docs,size:snap.size,empty:snap.empty,metadata:snap.metadata,
    forEach:fn=>snap.forEach(fn),docChanges:()=>[...changes,...missing],
  };
}
