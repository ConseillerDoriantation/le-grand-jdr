// ══════════════════════════════════════════════
// CONFIG FIREBASE — ES Module pur
// Aucun effet de bord sur window.*
// ══════════════════════════════════════════════

// Specifiers bare résolus par l'import map de index.html (version du SDK centralisée là-bas).
import { initializeApp }          from 'firebase/app';
import { getAuth,
         createUserWithEmailAndPassword,
         signInWithEmailAndPassword,
         signOut,
         onAuthStateChanged,
         GoogleAuthProvider,
         signInWithPopup,
         sendPasswordResetEmail,
         sendEmailVerification } from 'firebase/auth';
import { initializeFirestore,
         persistentLocalCache,
         persistentMultipleTabManager,
         doc, setDoc as sdkSetDoc, getDoc as sdkGetDoc, getDocFromCache as sdkGetDocFromCache,
         collection, collectionGroup, getDocs as sdkGetDocs, getDocsFromServer as sdkGetDocsFromServer,
         addDoc as sdkAddDoc, updateDoc as sdkUpdateDoc, deleteDoc as sdkDeleteDoc,
         writeBatch as sdkWriteBatch, runTransaction as sdkRunTransaction,
         query, where, or, orderBy, limit, startAt,
         onSnapshot as sdkOnSnapshot,
         increment, deleteField, arrayRemove, arrayUnion, FieldValue,
         serverTimestamp, Timestamp } from 'firebase/firestore';
import { firebaseConfig }          from './firebase-config.js';
import { recordFirestoreRead, recordFirestoreWrite, writeShape } from '../shared/firestore-metrics.js';

const app  = initializeApp(firebaseConfig);
const auth = getAuth(app);

// Persistance IndexedDB : Firestore sert les lectures depuis le cache local
// avant tout aller-retour réseau. Combiné avec onSnapshot, ça permet aux pages
// déjà visitées de réafficher leurs données instantanément, et coupe la
// majorité des lectures facturées entre sessions / reloads.
// `persistentMultipleTabManager` rend le cache compatible avec plusieurs onglets.
let db;
try {
  db = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() }),
  });
} catch (e) {
  // Fallback (navigateur sans IndexedDB, mode privé restrictif, etc.)
  console.warn('[firebase] persistance IndexedDB indisponible, fallback mémoire :', e?.message || e);
  db = initializeFirestore(app, {});
}

function _metricPath(ref) {
  return ref?.path
    || ref?._query?.path?.canonicalString?.()
    || ref?._key?.path?.canonicalString?.()
    || 'inconnu';
}

function _snapshotReadCount(snapshot, first) {
  if (!snapshot || snapshot.metadata?.fromCache) return 0;
  if (typeof snapshot.size === 'number') {
    if (first) return Math.max(1, snapshot.size);
    try { return snapshot.docChanges().length; } catch { return snapshot.size; }
  }
  return 1;
}

async function getDoc(ref) {
  const snapshot = await sdkGetDoc(ref);
  recordFirestoreRead(_metricPath(ref), 1, { cache: snapshot.metadata?.fromCache === true });
  return snapshot;
}

async function getDocFromCache(ref) {
  const snapshot = await sdkGetDocFromCache(ref);
  recordFirestoreRead(_metricPath(ref), 1, { cache: true });
  return snapshot;
}

async function getDocs(ref) {
  const snapshot = await sdkGetDocs(ref);
  recordFirestoreRead(_metricPath(ref), Math.max(1, snapshot.size || 0), { cache: snapshot.metadata?.fromCache === true });
  return snapshot;
}

async function getDocsFromServer(ref) {
  const snapshot = await sdkGetDocsFromServer(ref);
  recordFirestoreRead(_metricPath(ref), Math.max(1, snapshot.size || 0));
  return snapshot;
}

// set + { merge } (ou mergeFields) = écriture partielle : forme 'merge'.
const _setKind = options => (options?.merge || options?.mergeFields ? 'merge' : 'set');

// Écritures signalées dès leur envoi, avant la réponse du serveur : le relais de
// la table (features/vtt/vtt-direct.js) les montre aussitôt à leur auteur, comme
// le fait un abonnement Firestore. Un seul lecteur ; rien n'est retenu sans lui.
let _writeObserver = null;
const observeWrites = observer => { _writeObserver = observer; };
function _announceWrites(writes, sent) {
  if (!_writeObserver) return;
  try { _writeObserver(writes, sent); } catch (error) { console.warn('[firebase] suivi des écritures', error); }
}
const _writeOf = (kind, ref, args = []) => ({ kind, path: _metricPath(ref), args });

async function setDoc(ref, ...args) {
  const sent = sdkSetDoc(ref, ...args);
  _announceWrites([_writeOf(_setKind(args[1]), ref, args)], sent);
  const result = await sent;
  recordFirestoreWrite(_metricPath(ref), 1, writeShape(_setKind(args[1]), args[0]));
  return result;
}

async function addDoc(ref, ...args) {
  const result = await sdkAddDoc(ref, ...args);
  recordFirestoreWrite(_metricPath(ref), 1, writeShape('add', args[0]));
  return result;
}

async function updateDoc(ref, ...args) {
  const sent = sdkUpdateDoc(ref, ...args);
  _announceWrites([_writeOf('update', ref, args)], sent);
  const result = await sent;
  recordFirestoreWrite(_metricPath(ref), 1, writeShape('update', ...args));
  return result;
}

async function deleteDoc(ref) {
  const result = await sdkDeleteDoc(ref);
  recordFirestoreWrite(_metricPath(ref), 1, 'delete');
  return result;
}

function onSnapshot(ref, ...args) {
  let firstServerSnapshot = true;
  const wrapNext = next => snapshot => {
    const fromCache = snapshot.metadata?.fromCache === true;
    const initial = !fromCache && firstServerSnapshot;
    recordFirestoreRead(_metricPath(ref), _snapshotReadCount(snapshot, initial), { listener: true, initial });
    if (!fromCache) firstServerSnapshot = false;
    return next(snapshot);
  };
  const observerIndex = args.findIndex(value => value && typeof value === 'object' && typeof value.next === 'function');
  if (observerIndex >= 0) {
    const observer = args[observerIndex];
    args[observerIndex] = { ...observer, next: wrapNext(observer.next.bind(observer)) };
  } else {
    const nextIndex = args.findIndex(value => typeof value === 'function');
    if (nextIndex >= 0) args[nextIndex] = wrapNext(args[nextIndex]);
  }
  return sdkOnSnapshot(ref, ...args);
}

function writeBatch(firestore) {
  const batch = sdkWriteBatch(firestore);
  const writes = [], issued = [];
  const wrapped = {
    set(ref, ...args) { writes.push([_metricPath(ref), writeShape(_setKind(args[1]), args[0])]); issued.push(_writeOf(_setKind(args[1]), ref, args)); batch.set(ref, ...args); return wrapped; },
    update(ref, ...args) { writes.push([_metricPath(ref), writeShape('update', ...args)]); issued.push(_writeOf('update', ref, args)); batch.update(ref, ...args); return wrapped; },
    delete(ref) { writes.push([_metricPath(ref), 'delete']); batch.delete(ref); return wrapped; },
    async commit() {
      const sent = batch.commit();
      _announceWrites(issued, sent);
      const result = await sent;
      writes.forEach(([path, shape]) => recordFirestoreWrite(path, 1, shape));
      return result;
    },
  };
  return wrapped;
}

function runTransaction(firestore, updateFunction, options) {
  let committedWrites = [], committed = [];
  return sdkRunTransaction(firestore, async transaction => {
    const attemptWrites = [], issued = [];
    const wrapped = Object.create(transaction);
    wrapped.get = async ref => {
      const snapshot = await transaction.get(ref);
      recordFirestoreRead(_metricPath(ref), 1);
      return snapshot;
    };
    wrapped.set = (ref, ...args) => { attemptWrites.push([_metricPath(ref), writeShape(_setKind(args[1]), args[0])]); issued.push(_writeOf(_setKind(args[1]), ref, args)); transaction.set(ref, ...args); return wrapped; };
    wrapped.update = (ref, ...args) => { attemptWrites.push([_metricPath(ref), writeShape('update', ...args)]); issued.push(_writeOf('update', ref, args)); transaction.update(ref, ...args); return wrapped; };
    wrapped.delete = ref => { attemptWrites.push([_metricPath(ref), 'delete']); transaction.delete(ref); return wrapped; };
    const result = await updateFunction(wrapped);
    committedWrites = attemptWrites;
    committed = issued;
    return result;
  }, options).then(result => {
    _announceWrites(committed, Promise.resolve());
    committedWrites.forEach(([path, shape]) => recordFirestoreWrite(path, 1, shape));
    return result;
  });
}


export {
  auth, db,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  onAuthStateChanged,
  GoogleAuthProvider,
  signInWithPopup,
  sendPasswordResetEmail,
  sendEmailVerification,
  doc, setDoc, getDoc, getDocFromCache,
  collection, collectionGroup, getDocs, getDocsFromServer,
  addDoc, updateDoc, deleteDoc,
  writeBatch, runTransaction,
  query, where, or, orderBy, limit, startAt,
  onSnapshot, observeWrites,
  increment, deleteField, arrayRemove, arrayUnion, FieldValue,
  serverTimestamp, Timestamp,
};
