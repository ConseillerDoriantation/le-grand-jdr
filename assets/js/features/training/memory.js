// Adaptateur de l'iframe d'entraînement uniquement. Pas de SDK ni de stockage
// persistant : une instance et un seul personnage par ouverture de la table.
export const db = Object.freeze({ training:true });
export const auth = { currentUser:{ uid:'solo' } };
const documents = new Map();
const observers = new Set();
const metadata = { fromCache:false, hasPendingWrites:false };
let serial = 0;

export class Timestamp {
  constructor(ms) { this.seconds = Math.floor(ms / 1000); this.nanoseconds = (ms % 1000) * 1e6; }
  toMillis() { return this.seconds * 1000 + this.nanoseconds / 1e6; }
  toDate() { return new Date(this.toMillis()); }
  valueOf() { return this.toMillis(); }
  static now() { return new Timestamp(Date.now()); }
  static fromMillis(ms) { return new Timestamp(ms); }
}
export const serverTimestamp = () => Timestamp.now();
export class FieldValue {
  constructor(kind, value) { this.kind = kind; this.value = value; }
}
export const increment = amount => new FieldValue('add', amount);
export const deleteField = () => new FieldValue('delete');
export const arrayUnion = (...items) => new FieldValue('union', items);
export const arrayRemove = (...items) => new FieldValue('remove', items);

const pathFor = (base, parts) => [base.path, ...parts].filter(Boolean).join('/');
export function collection(base, ...parts) {
  return { path:pathFor(base, parts), collection:true };
}
export function doc(base, ...parts) {
  const path = pathFor(base, parts.length ? parts : ['entry-' + ++serial]);
  return { path, id:path.split('/').pop() };
}
export const query = (ref, ...rules) => ({ ...ref, rules });
export const or = (...rules) => row => rules.some(test => test(row));
export const orderBy = (field, dir) => ({ field, dir });
export const limit = count => ({ count });
export function where(field, op, value) {
  if (op === '==') return row => row[field] === value;
  if (op === '>') return row => row[field] > value;
  if (op === 'in') return row => value.includes(row[field]);
  if (op === 'array-contains') return row => row[field]?.includes(value);
  throw new Error('Filtre inconnu sur le terrain : ' + op);
}

function copy(value) {
  if (!value || typeof value !== 'object') return value;
  if (value instanceof Timestamp) return Timestamp.fromMillis(value.toMillis());
  if (value instanceof Date) return new Date(value);
  if (Array.isArray(value)) return value.map(copy);
  return Object.fromEntries(Object.entries(value).map(([k,v]) => [k, copy(v)]));
}

function patch(row, fields, merge, dotted) {
  const result = { ...row };
  for (const [key, val] of Object.entries(fields)) {
    const [head, ...tail] = dotted ? key.split('.') : [key];
    if (['__proto__', 'prototype', 'constructor'].includes(head)) throw new Error('Clé invalide.');
    const before = result[head];
    if (tail.length) result[head] = patch(before, { [tail.join('.')]:val }, false, true);
    else if (val instanceof FieldValue) {
      if (val.kind === 'delete') delete result[head];
      else if (val.kind === 'add') result[head] = (Number(before) || 0) + val.value;
      else {
        const items = Array.isArray(before) ? before.slice() : [];
        const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
        if (val.kind === 'remove') result[head] = items.filter(item => !val.value.some(v => same(v,item)));
        else {
          for (const item of val.value) if (!items.some(v => same(v,item))) items.push(copy(item));
          result[head] = items;
        }
      }
    } else if (merge && val?.constructor === Object && Object.keys(val).length) {
      result[head] = patch(before,val,true,false);
    } else result[head] = copy(val);
  }
  return result;
}

function snapshot(ref, value = documents.get(ref.path)) {
  return { ref, id:ref.id, metadata, exists:() => value !== undefined, data:() => copy(value) };
}

function list(ref, previous = new Map()) {
  const rules = ref.rules || [];
  const filters = rules.filter(rule => typeof rule === 'function');
  const order = rules.find(r => r.field);
  const max = rules.find(r => r.count)?.count;
  const entries = [];
  for (const [path, value] of documents) {
    if (path.slice(0, path.lastIndexOf('/')) === ref.path && filters.every(check => check(value))) entries.push([path, value]);
  }
  if (order) {
    const sign = order.dir === 'desc' ? -1 : 1;
    if (sign < 0) entries.reverse();
    entries.sort((a,b) => sign * (a[1][order.field] - b[1][order.field]));
  }
  const rows = new Map(entries.slice(0, max));
  const docs = [];
  const changes = [];
  for (const [path,value] of rows) {
    const item = snapshot(doc(db,path),value);
    docs.push(item);
    if (previous.get(path) !== value) changes.push({ type:previous.has(path) ? 'modified' : 'added', doc:item });
  }
  for (const [path,value] of previous) {
    if (!rows.has(path)) changes.push({ type:'removed', doc:snapshot(doc(db,path),value) });
  }
  const result = { metadata, docs, empty:!docs.length, size:docs.length, forEach:cb => docs.forEach(cb), docChanges:() => changes };
  return { rows, result };
}

export const getDoc = async ref => snapshot(ref);
export const getDocFromCache = getDoc;
export const getDocs = async ref => list(ref).result;
export const getDocsFromServer = getDocs;

export function onSnapshot(ref, ...args) {
  const next = args.find(arg => typeof arg === 'function');
  let previous;
  const notify = paths => {
    if (!observers.has(notify)) return;
    if (ref.collection) {
      if (paths && !paths.some(path => path.startsWith(ref.path + '/'))) return;
      const { rows, result } = list(ref, previous);
      const send = !previous || result.docChanges().length;
      previous = rows;
      if (send) next(result);
    } else if (!paths || paths.includes(ref.path)) next(snapshot(ref));
  };
  observers.add(notify);
  queueMicrotask(() => notify());
  return () => observers.delete(notify);
}

export function writeBatch() {
  const writes = [];
  const batch = {
    set(ref, data, opts) { writes.push({ ref, data, merge:!!opts?.merge, partial:!!opts?.mergeFields }); return batch; },
    update(ref,data) { writes.push({ ref, data, update:true }); return batch; },
    delete(ref) { writes.push({ ref, remove:true }); return batch; },
    async commit() {
      const changes = new Map();
      for (const {ref, data, merge, partial, remove, update} of writes) {
        const key = ref.path;
        const before = changes.has(key) ? changes.get(key) : documents.get(key);
        if (update && !before) throw new Error('Cible absente du terrain : ' + key);
        changes.set(key, remove ? null : patch(merge || partial || update ? before : null, data, merge, update));
      }
      for (const [key, value] of changes) {
        if (value === null) documents.delete(key);
        else documents.set(key, value);
      }
      const paths = [...changes.keys()];
      if (paths.length) for (const notify of observers) queueMicrotask(() => notify(paths));
    },
  };
  return batch;
}
export const setDoc = (...args) => writeBatch().set(...args).commit();
export const updateDoc = (...args) => writeBatch().update(...args).commit();
export const deleteDoc = ref => writeBatch().delete(ref).commit();
export async function addDoc(col, data) {
  const ref = doc(col);
  await setDoc(ref, data);
  return ref;
}
let transactions = Promise.resolve();
export function runTransaction(_, work) {
  const execute = async () => {
    const batch = writeBatch();
    const result = await work({ ...batch, get:getDoc });
    await batch.commit();
    return result;
  };
  transactions = transactions.then(execute, execute);
  return transactions;
}

// Les modules communs importent aussi ces opérations, jamais disponibles ici.
function unavailable() { throw new Error('Opération indisponible en entraînement.'); }
// Le VTT détache son observateur à la fermeture même en solo. Aucun relais
// réseau ne doit, en revanche, pouvoir s'abonner aux écritures du terrain.
export function observeWrites(observer) {
  if (observer) unavailable();
}
export {
  unavailable as collectionGroup, unavailable as startAt,
  unavailable as createUserWithEmailAndPassword, unavailable as signInWithEmailAndPassword,
  unavailable as signOut, unavailable as onAuthStateChanged, unavailable as GoogleAuthProvider,
  unavailable as signInWithPopup, unavailable as signInWithRedirect, unavailable as getRedirectResult,
  unavailable as sendPasswordResetEmail, unavailable as sendEmailVerification,
};
