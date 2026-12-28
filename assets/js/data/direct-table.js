// ══════════════════════════════════════════════════════════════════════════════
// RELAIS DIRECT DE LA TABLE — logique pure (aucun import Firebase)
// ──────────────────────────────────────────────────────────────────────────────
// Firestore facture chaque pion modifié à CHAQUE client qui l'écoute. Ici, seul
// le MJ écoute Firestore ; son navigateur recopie les pions dans une table
// éphémère de Realtime Database, que les joueurs suivent sans lecture facturée.
//
// Firestore reste la seule source de vérité : toutes les écritures y vont, avec
// les règles habituelles. Le relais disparaît avec le MJ et ne contient rien
// d'unique. Sans relais, chaque joueur réécoute Firestore de lui-même.
//
//   tables/{clé} = { gm, scene, pawns: { [pion]: { [champ]: "json" } } }
//
// Un champ = une chaîne JSON : Realtime Database efface les null et les listes
// vides, que la table distingue. Seuls les champs modifiés repartent.
// Voir docs/realtime-database.md.
// ══════════════════════════════════════════════════════════════════════════════

const TIME = '§t';
const STALL_MS = 8000;          // MJ coupé de Firestore : au-delà, le relais se retire
const FIRST_WAIT_MS = 1200;     // joueur : attente du relais avant d'écouter Firestore
const LOST_WAIT_MS = 2000;      // relais disparu ou scène en cours de changement
const OFFLINE_MS = 4000;        // joueur coupé de Realtime Database
const ECHO_MS = 6000;           // une écriture confirmée doit revenir par le relais
const DISTRUST_MS = 120_000;    // relais muet : rester sur Firestore ce temps-là
const DETACH_MS = 10_000;       // changement de scène : garder la connexion
const MAX_REFUSALS = 3;

// Clés Realtime Database : . # $ [ ] / interdits.
export const directKey = name => encodeURIComponent(name).replace(/\./g, '%2E');
const plainName = decodeURIComponent;

// Clés triées : la même valeur donne le même texte chez le MJ et chez le joueur.
function stable(value) {
  if (!value || typeof value !== 'object') return value;
  if (typeof value.toMillis === 'function') return { [TIME]: [value.seconds, value.nanoseconds] };
  if (Array.isArray(value)) return value.map(stable);
  return Object.fromEntries(Object.keys(value).sort()
    .filter(key => value[key] !== undefined).map(key => [key, stable(value[key])]));
}

export const packValue = value => JSON.stringify(stable(value));

export function packToken(data) {
  return Object.fromEntries(Object.entries(data)
    .filter(([, value]) => value !== undefined)
    .map(([field, value]) => [directKey(field), packValue(value)]));
}

// Toujours une copie neuve, comme doc.data() : la table modifie parfois ses pions.
export function unpackToken(raw, timestamp = (seconds, nanoseconds) => ({ seconds, nanoseconds })) {
  const revive = (_, value) => (Array.isArray(value?.[TIME]) ? timestamp(...value[TIME]) : value);
  return Object.fromEntries(Object.entries(raw).map(([field, json]) => [plainName(field), JSON.parse(json, revive)]));
}

function sameToken(a, b) {
  const fields = Object.keys(a);
  return fields.length === Object.keys(b).length && fields.every(field => a[field] === b[field]);
}

// Chemins à modifier pour passer de `before` à `after` (Map pion → champs).
export function directPatch(before, after) {
  const patch = {};
  for (const [id, raw] of after) {
    const path = `pawns/${directKey(id)}`, old = before.get(id);
    if (!old) { patch[path] = raw; continue; }
    for (const field of new Set([...Object.keys(old), ...Object.keys(raw)])) {
      if (old[field] !== raw[field]) patch[`${path}/${field}`] = raw[field] ?? null;
    }
  }
  for (const id of before.keys()) if (!after.has(id)) patch[`pawns/${directKey(id)}`] = null;
  return patch;
}

const validLink = link => (typeof link?.key === 'string' && link.key && typeof link.gm === 'string' ? link : null);

// ── Côté MJ ──────────────────────────────────────────────────────────────────
// `roster` : flux « tous les PJ + scène partagée » déjà ouvert par la table.
// Si la scène partagée a changé depuis, `listenScene` complète avec elle.
export function createTableHost({ rt, uid, members, announce, listenScene, newKey, jitter = () => 500 + Math.random() * 2000 }) {
  let key = newKey(), link = null, rival = null, known = null;
  let connected = false, open = false, seen = false, stopped = false, failures = 0;
  let roster = null, sceneId = null, scene = null, stopScene = null, stopOwn = null;
  let sent = new Map(), sentScene = null, stallTimer = null;
  const release = rt.hold();
  const path = () => `tables/${key}`;
  const rows = snap => new Map(snap.docs.map(doc => [doc.id, packToken(doc.data())]));

  function forget() {
    open = seen = false;
    sent = new Map();
    stopOwn?.();
    stopOwn = null;
  }
  function close() {
    if (!open) return;
    const old = path();
    forget();
    rt.remove(old).catch(() => {});
  }
  // Règles absentes, ou clé prise par un autre : une clé neuve, puis abandon.
  function refused(at) {
    if (at !== key || stopped) return;
    forget();
    if (++failures >= MAX_REFUSALS) { stop(); return; }
    key = newKey();
    publish();
  }
  function freshSource(snap) {
    if (!snap.metadata?.fromCache) {
      clearTimeout(stallTimer);
      stallTimer = null;
      return true;
    }
    stallTimer ??= setTimeout(() => { stallTimer = null; close(); }, STALL_MS);
    return false;
  }
  function followScene() {
    const wanted = roster && sceneId && roster.pageId !== sceneId ? sceneId : null;
    if ((scene?.id ?? null) === wanted) return;
    stopScene?.();
    stopScene = null;
    const current = scene = wanted && { id: wanted, pawns: null };
    if (!current) return;
    stopScene = listenScene(wanted, snap => {
      if (scene !== current || !freshSource(snap)) return;
      current.pawns = rows(snap);
      publish();
    }, () => { if (scene === current) { scene = null; close(); } });
  }
  function publish() {
    if (stopped || !connected || !roster || !sceneId || (scene && !scene.pawns)) return;
    if (rival && rival.alive !== false) return;
    // Un membre retiré connaît la clé : la table change aussitôt d'adresse.
    const list = members();
    if (known?.some(id => !list.includes(id))) { close(); key = newKey(); }
    known = [...list];

    const here = packValue(sceneId);
    const pawns = new Map([...roster.pawns, ...(scene?.pawns || [])]
      .filter(([, raw]) => raw.type === '"player"' || raw.pageId === here));
    const at = key;
    if (open) {
      const patch = directPatch(sent, pawns);
      if (sentScene !== sceneId) patch.scene = sceneId;
      sent = pawns;
      sentScene = sceneId;
      if (Object.keys(patch).length) rt.update(path(), patch).catch(() => refused(at));
      return;
    }
    open = true;
    sent = pawns;
    sentScene = sceneId;
    rt.removeOnDisconnect(path()).catch(() => {});
    // Une ancienne connexion qui expire peut effacer la table d'une plus récente.
    stopOwn = rt.watch(`${path()}/gm`, value => {
      if (value === uid) seen = true;
      else if (seen && open) { forget(); publish(); }
    }, () => {});
    rt.set(path(), {
      gm: uid, scene: sceneId,
      pawns: Object.fromEntries([...pawns].map(([id, raw]) => [directKey(id), raw])),
    }).then(() => {
      if (at !== key || stopped) return;
      failures = 0;
      if (link?.key !== key) announce({ key, gm: uid });
    }, () => refused(at));
  }
  function stop() {
    if (stopped) return;
    close();
    stopped = true;
    clearTimeout(stallTimer);
    stopScene?.();
    rival?.stop?.();
    stopConnection();
    release();
  }
  const stopConnection = rt.watch('.info/connected', value => {
    connected = value === true;
    if (connected) publish();
    else forget();
  }, () => {});

  return {
    get open() { return open; },
    get stopped() { return stopped; },
    stop,
    scene(id) {
      if (sceneId === (id || null)) return;
      sceneId = id || null;
      followScene();
      if (sceneId) publish(); else close();
    },
    roster(snap) {
      if (!snap) { roster = null; followScene(); close(); return; }
      if (!freshSource(snap)) return;
      roster = { pageId: snap.pageId || null, pawns: rows(snap) };
      followScene();
      publish();
    },
    // Lien annoncé dans la séance. Un autre MJ relaie déjà : prendre le relais
    // seulement quand sa table disparaît.
    link(value) {
      link = validLink(value);
      const other = link && link.key !== key ? link : null;
      if ((rival?.key ?? null) === (other?.key ?? null)) return;
      rival?.stop?.();
      rival = null;
      if (!other) { publish(); return; }
      const current = rival = { key: other.key, alive: undefined };
      const claim = () => {
        if (rival !== current || current.alive || stopped) return;
        if (open) announce({ key, gm: uid }); else publish();
      };
      current.stop = rt.watch(`tables/${directKey(other.key)}/gm`, gm => {
        if (rival !== current) return;
        const before = current.alive;
        current.alive = gm === other.gm;
        if (current.alive) close();
        else if (before) setTimeout(claim, jitter());
        else claim();
      }, () => { current.alive = false; claim(); });
    },
  };
}

// ── Côté joueur ──────────────────────────────────────────────────────────────
// Livre des « snapshots » de même forme que Firestore, d'où qu'ils viennent.
const LIVE = Object.freeze({ fromCache: false, hasPendingWrites: false });

export function createTableFollower({ rt, uid, timestamp, sentinel = () => null, onSource = () => {} }) {
  const me = packValue(uid);
  let link = null, table = null, attached = null, detachTimer = null, distrusted = null;
  let view = null;             // écoute en cours : une seule scène à la fois
  const own = new Map();       // pion → champ → écriture locale pas encore relayée

  const usable = () => !!view && !!table?.alive && table.scene === view.pageId && distrusted?.key !== link?.key;
  const hopeful = () => !!link && distrusted?.key !== link.key && (!attached?.answered || (table?.alive && table.scene !== view.pageId));

  // ── Connexion à la table annoncée ──
  function detach() {
    clearTimeout(detachTimer);
    detachTimer = null;
    clearTimeout(attached?.offline);
    attached?.stops.forEach(stop => stop());
    attached = null;
  }
  function attach() {
    if (attached?.key === (link?.key ?? null) || !link || !view) return;
    detach();
    table = null;
    dropOwn();
    const current = attached = { key: link.key, answered: false, stops: [rt.hold()], offline: null };
    const { gm } = link;
    const follow = () => rt.watch(`tables/${directKey(current.key)}`, value => {
      if (attached !== current) return;
      current.answered = true;
      // `gm` est garanti par les règles : une autre personne ne peut pas se
      // faire passer pour le relais annoncé par la séance.
      if (value?.gm === gm) table = { alive: true, scene: value.scene, pawns: value.pawns || {} };
      else if (table) table.alive = false;
      settleOwn();
      choose();
    }, () => {
      if (attached !== current) return;
      current.answered = true;
      if (table) table.alive = false;
      choose();
    });
    let stopTable = follow(), online = false;
    current.stops.push(() => stopTable?.(), rt.watch('.info/connected', value => {
      if (attached !== current) return;
      clearTimeout(current.offline);
      if (value === true) {
        online = true;
        // Après une vraie coupure, repartir d'une réponse du serveur.
        if (!stopTable) { current.answered = false; stopTable = follow(); }
      } else if (online) {
        current.offline = setTimeout(() => {
          online = false;
          stopTable?.();
          stopTable = null;
          current.answered = true;
          if (table) table.alive = false;
          choose();
        }, OFFLINE_MS);
      }
    }, () => {}));
  }

  // ── Choix de la source ──
  // Après une coupure, le MJ peut revenir AVANT la mise à jour de son
  // propre cache. Ne pas ressusciter un pion retiré, ni écraser des PV
  // confirmés. Réévaluer aux prochains changements des deux flux existants.
  function caughtUp() {
    if (view.source !== 'firestore') return true;
    if (view.last?.metadata?.hasPendingWrites) return false;
    if (!view.recovering) return true;
    if (!view.last || view.last.metadata?.fromCache) return false;
    const here = packValue(view.pageId);
    const expected = new Map();
    for (const doc of view.last.docs) {
      const data = doc.data();
      if (data.pageId === view.pageId || data.type === 'player') expected.set(directKey(doc.id),packToken(data));
    }
    for (const [id,raw] of Object.entries(table.pawns)) {
      if (raw.pageId !== here && !isMine(raw)) continue;
      if (!expected.has(id) || !sameToken(raw,expected.get(id))) return false;
      expected.delete(id);
    }
    return expected.size === 0;
  }

  function choose() {
    if (!view) return;
    if (usable()) {
      if (!caughtUp()) return;
      clearTimeout(view.timer);
      view.timer = null;
      if (view.source !== 'direct') {
        view.stop?.();
        view.stop = null;
        if (view.last) view.known = new Map(view.last.docs.map(doc => [doc.id, packToken(doc.data())]));
        view.last = null;
        view.source = 'direct';
        view.recovering = false;
        onSource('direct');
      }
      emit();
      return;
    }
    if (view.source === 'firestore' || view.timer) {
      // Le relais répond « absent » : inutile d'attendre la fin du délai.
      if (view.timer && !view.source && !hopeful()) listenFirestore();
      return;
    }
    if (!view.source && !hopeful()) { listenFirestore(); return; }
    const current = view;
    view.timer = setTimeout(() => {
      if (view !== current) return;
      if (usable()) choose(); else listenFirestore();
    }, view.source ? LOST_WAIT_MS : FIRST_WAIT_MS);
  }
  function listenFirestore() {
    const current = view, known = view.source === 'direct' ? view.known : null;
    clearTimeout(view.timer);
    view.timer = null;
    view.source = 'firestore';
    view.recovering = !!known;
    onSource('firestore');
    let resume = known;
    view.stop = view.listen(snap => {
      if (view !== current || current.source !== 'firestore') return;
      if (resume) {
        // Le cache date d'avant le relais : ne pas faire reculer les pions.
        if (snap.metadata?.fromCache) return;
        const ids = new Set(snap.docs.map(doc => doc.id));
        const gone = [...resume].filter(([id]) => !ids.has(id));
        resume = null;
        current.last = snap;
        current.receive(snapshot(snap.docs, [
          ...snap.docs.map(doc => ({ type: 'added', doc })),
          ...gone.map(([id, raw]) => ({ type: 'removed', doc: tokenDoc(id, raw) })),
        ], snap.metadata));
        if (view === current && usable()) choose();
        return;
      }
      current.last = snap;
      current.receive(snap);
      if (view === current && usable()) choose();
    });
  }

  // ── Livraison ──
  const tokenDoc = (id, raw) => ({ id, exists: () => true, data: () => unpackToken(raw, timestamp) });
  const snapshot = (docs, changes, metadata = LIVE) => ({
    docs, size: docs.length, empty: !docs.length, metadata,
    forEach: visit => docs.forEach(visit), docChanges: () => changes,
  });
  const isMine = raw => raw.ownerId === me
    || (raw.controlDelegates && JSON.parse(raw.controlDelegates)?.includes?.(uid));

  function emit() {
    if (view?.source !== 'direct') return;
    const here = packValue(view.pageId), next = new Map();
    const ids = new Set([...Object.keys(table.pawns).map(plainName), ...own.keys()]);
    for (const id of ids) {
      const raw = withOwn(id, table.pawns[directKey(id)]);
      if (raw && (raw.pageId === here || isMine(raw))) next.set(id, raw);
    }
    // Le relais ne porte que la scène et les PJ. Une créature confiée au joueur
    // mais rangée hors scène reste telle que Firestore l'a donnée.
    for (const [id, raw] of view.known) {
      if (!next.has(id) && !table.pawns[directKey(id)] && raw.type !== '"player"'
        && (!raw.pageId || raw.pageId === 'null') && isMine(raw)) next.set(id, raw);
    }
    const changes = [];
    for (const [id, raw] of next) {
      const before = view.known.get(id);
      if (!before) changes.push({ type: 'added', doc: tokenDoc(id, raw) });
      else if (!sameToken(before, raw)) changes.push({ type: 'modified', doc: tokenDoc(id, raw) });
    }
    for (const [id, raw] of view.known) if (!next.has(id)) changes.push({ type: 'removed', doc: tokenDoc(id, raw) });
    view.known = next;
    if (!changes.length && view.delivered) return;
    view.delivered = true;
    view.receive(snapshot([...next].map(([id, raw]) => tokenDoc(id, raw)), changes));
  }

  // ── Écritures du joueur ──
  // Firestore montre une écriture locale avant la réponse du serveur. Garder ce
  // comportement : deux coups rapprochés doivent partir des PV à jour.
  const relayed = (id, field) => table?.pawns[directKey(id)]?.[field] ?? null;
  function dropOwn() {
    for (const fields of own.values()) for (const write of fields.values()) clearTimeout(write.timer);
    own.clear();
  }
  function drop(id, field) {
    const fields = own.get(id);
    clearTimeout(fields?.get(field)?.timer);
    fields?.delete(field);
    if (fields && !fields.size) own.delete(id);
  }
  function withOwn(id, raw) {
    const fields = own.get(id);
    if (!fields) return raw;
    const result = { ...raw };
    for (const [field, { value }] of fields) {
      if (value === null) delete result[field]; else result[field] = value;
    }
    return result;
  }
  function settleOwn() {
    if (!table?.alive) return;
    for (const [id, fields] of [...own]) for (const [field, write] of [...fields]) {
      const now = relayed(id, field);
      if (now === write.value || (write.acked && now !== write.atAck && !write.mine.has(now))) drop(id, field);
    }
  }
  function distrust() {
    clearTimeout(distrusted?.timer);
    const entry = distrusted = { key: link?.key };
    entry.timer = setTimeout(() => { if (distrusted === entry) { distrusted = null; choose(); } }, DISTRUST_MS);
    dropOwn();
    if (view?.source === 'direct') listenFirestore();
  }
  // Champs prévisibles d'une écriture : Map champ → texte (null = supprimé).
  function predict({ kind, args }, exists) {
    if (kind === 'delete' || (kind === 'set' && exists) || (kind !== 'set' && !exists)) return new Map();
    let pairs;
    if (kind === 'update' && typeof args[0] === 'string') {
      pairs = args.filter((_, i) => i % 2 === 0).map((field, i) => [field, args[i * 2 + 1]]);
    } else pairs = Object.entries(args[0] || {});
    const result = new Map();
    for (const [field, value] of pairs) {
      if (typeof field !== 'string' || (kind === 'update' && field.includes('.')) || value === undefined) continue;
      if (kind === 'merge' && value && typeof value === 'object' && !Array.isArray(value) && !sentinel(value)) continue;
      const special = sentinel(value);
      if (special && special !== 'delete') continue;
      result.set(directKey(field), special ? null : packValue(value));
    }
    return result;
  }

  return {
    get source() { return view?.source ?? null; },
    link(value) {
      const next = validLink(value);
      if (next?.key === link?.key && next?.gm === link?.gm) return;
      link = next;
      if (!link) { detach(); if (table) table.alive = false; }
      attach();
      choose();
    },
    follow({ pageId, listen, receive }) {
      const current = view = { pageId, listen, receive, source: null, stop: null, timer: null, last: null, known: new Map(), delivered: false };
      clearTimeout(detachTimer);
      detachTimer = null;
      attach();
      choose();
      return () => {
        clearTimeout(current.timer);
        current.stop?.();
        current.stop = null;
        if (view !== current) return;
        view = null;
        detachTimer = setTimeout(() => { detach(); table = null; dropOwn(); }, DETACH_MS);
      };
    },
    // `writes` : [{ id, kind, args }] au moment de l'envoi ; `sent` : la promesse.
    wrote(writes, sent) {
      if (!table?.alive || view?.source !== 'direct') return;
      const mine = [];
      for (const write of writes) {
        const exists = !!table.pawns[directKey(write.id)] || own.has(write.id);
        for (const [field, value] of predict(write, exists)) {
          const before = own.get(write.id)?.get(field), now = relayed(write.id, field);
          if (!before && now === value) continue;
          clearTimeout(before?.timer);
          const entry = { value, base: now, mine: new Set([...(before?.mine || []), value]), acked: false, atAck: null, timer: null };
          if (!own.has(write.id)) own.set(write.id, new Map());
          own.get(write.id).set(field, entry);
          mine.push([write.id, field, entry]);
        }
      }
      if (!mine.length) return;
      const current = () => mine.filter(([id, field, entry]) => own.get(id)?.get(field) === entry);
      setTimeout(emit, 0);
      sent.then(() => {
        for (const [id, field, entry] of current()) {
          entry.acked = true;
          entry.atAck = relayed(id, field);
          entry.timer = setTimeout(() => {
            if (own.get(id)?.get(field) !== entry) return;
            // Rien n'est revenu depuis l'envoi : le relais ne transmet plus.
            if (relayed(id, field) === entry.base) { distrust(); return; }
            drop(id, field);
            emit();
          }, ECHO_MS);
        }
      }, () => {
        for (const [id, field] of current()) drop(id, field);
        emit();
      });
    },
    stop() {
      clearTimeout(view?.timer);
      view?.stop?.();
      view = null;
      clearTimeout(distrusted?.timer);
      distrusted = null;
      detach();
      dropOwn();
      link = table = null;
    },
  };
}
