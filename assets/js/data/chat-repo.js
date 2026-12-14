// Accès Firestore de la messagerie (features/chat.js) : adventures/{aid}/chat*.
//
// Le chat a besoin de requêtes que data/firestore.js n'offre pas (array-contains,
// orderBy + limit paginé, horodatage serveur estimé, lecture cache d'abord) et
// d'écritures « silencieuses » (pas d'indicateur de sauvegarde ni de champ
// createdAt ajouté à chaque message). Ce module garde donc les appels du SDK,
// à l'identique, mais hors de la feature : chat.js ne touche plus à Firestore.
//
// Toutes les fonctions supposent une aventure courante : chat.js vérifie la
// portée (aventure + uid) avant d'appeler.

import {
  db, collection, query, where, orderBy, limit, startAt, onSnapshot, addDoc, updateDoc,
  serverTimestamp, doc, getDoc, getDocFromCache, setDoc, deleteDoc, deleteField, writeBatch,
} from '../config/firebase.js';
import { getCurrentAdventureId } from './firestore.js';

const _col = (name) => collection(db, 'adventures', getCurrentAdventureId(), name);
const _ref = (name, id) => doc(db, 'adventures', getCurrentAdventureId(), name, id);
// serverTimestamps 'estimate' : un message local s'affiche tout de suite à sa place.
const _rows = (snap, idKey = 'id') => snap.docs.map(d => ({ [idKey]: d.id, ...d.data({ serverTimestamps: 'estimate' }) }));

// ── Abonnements ─────────────────────────────────────────────────────────────
// Groupes et MP dont je suis membre.
export function watchMyConvos(uid, onList, onError) {
  return onSnapshot(query(_col('chatConvos'), where('members', 'array-contains', uid)),
    snap => onList(_rows(snap)), onError);
}
// Messages d'une conversation, du plus ancien au plus récent (voir
// features/chat/chat-thread.js) : les `max` derniers, ou `max` à partir du
// curseur `startAtDoc` (inclus) vers le passé. onList reçoit aussi le
// curseur du plus ancien.
export function watchConvoMessages(convoId, { max, startAtDoc, since } = {}, onList, onError) {
  // Avant l'ouverture du tiroir, seul le compteur des non-lus de l'aventure
  // est affiché. Même ordre de tri, mêmes champs que le fil complet.
  const unread = Number.isFinite(since) && since > 0 && !startAtDoc;
  const range = [...(startAtDoc ? [startAt(startAtDoc)] : []), limit(max)];
  return onSnapshot(
    query(_col('chatMessages'), where('convoId', '==', convoId),
      ...(unread ? [where('at', '>', new Date(since))] : []), orderBy('at', 'desc'), ...range),
    snap => onList(_rows(snap).reverse(), snap.docs[snap.docs.length - 1] || null), onError);
}
// Indicateurs « écrit… » de la conversation ouverte : 1 doc par joueur (id = uid).
// Filtré côté serveur : la frappe dans une autre conversation n'est pas facturée.
export function watchTyping(convoId, onList, onError) {
  return onSnapshot(query(_col('chatTyping'), where('convoId', '==', convoId)),
    snap => onList(_rows(snap, 'uid')), onError);
}
// Accusés de lecture d'un joueur (pour le « Vu » des MP).
export function watchChatReadsOf(uid, onData, onError) {
  return onSnapshot(_ref('chatReads', uid), snap => onData(snap.data() || {}), onError);
}

// ── Lectures ────────────────────────────────────────────────────────────────
export async function loadChatReads(uid) {
  return (await getDoc(_ref('chatReads', uid))).data() || {};
}
// Image d'un message : cache IndexedDB (0 lecture facturée) puis serveur.
export async function loadChatImage(id) {
  const ref = _ref('chatImages', id);
  let snap = null;
  try { snap = await getDocFromCache(ref); } catch { /* pas encore en cache */ }
  if (!snap || !snap.exists()) { try { snap = await getDoc(ref); } catch { return null; } }
  return snap?.data()?.data || null;
}
// Profil d'un membre : null si le compte n'existe plus ; rejette si refusé.
export async function loadUserProfile(uid) {
  const snap = await getDoc(doc(db, 'users', uid));
  return snap.exists() ? (snap.data() || {}) : null;
}

// ── Écritures ───────────────────────────────────────────────────────────────
export async function sendChatMessage(msg) {
  return (await addDoc(_col('chatMessages'), { ...msg, at: serverTimestamp() })).id;
}
// Image + message en un seul commit : jamais d'image orpheline si le message est
// refusé, et les documents lus par les règles (aventure, conversation) ne sont
// facturés qu'une fois pour les deux créations. L'id de l'image est connu avant
// l'envoi (mise en cache locale avant le 1er snapshot du message).
export function sendChatImageMessage(image, msg) {
  const imageRef = doc(_col('chatImages'));
  const batch = writeBatch(db);
  batch.set(imageRef, { ...image, at: serverTimestamp() });
  batch.set(doc(_col('chatMessages')), { ...msg, imageId: imageRef.id, at: serverTimestamp() });
  return { imageId: imageRef.id, done: batch.commit() };
}
export function editChatMessage(id, text) {
  return updateDoc(_ref('chatMessages', id), { text, editedAt: serverTimestamp() });
}
// emo vide → retire ma réaction.
export function setChatReaction(id, uid, emo) {
  return updateDoc(_ref('chatMessages', id), { [`reactions.${uid}`]: emo ? emo : deleteField() });
}
export function deleteChatMessage(id) { return deleteDoc(_ref('chatMessages', id)); }
export function deleteChatImage(id) { return deleteDoc(_ref('chatImages', id)); }

const _emptyPreview = () => ({ lastText: '', lastSenderName: '', lastSenderId: '', lastAt: serverTimestamp() });
export async function createGroupConvo(data) {
  return (await addDoc(_col('chatConvos'), { ...data, ..._emptyPreview() })).id;
}
// MP : id déterministe, création seule (la règle refuse la lecture d'un doc absent).
export function createDmConvo(id, data) {
  return setDoc(_ref('chatConvos', id), { ...data, ..._emptyPreview() });
}
export function updateConvo(id, patch) { return updateDoc(_ref('chatConvos', id), patch); }
// `adventureId` : aventure du message, capturée à l'envoi (la portée courante a pu
// changer pendant l'attente de l'écriture du message).
export function bumpConvoPreview(adventureId, id, lastText, lastSenderName, lastSenderId) {
  return updateDoc(doc(db, 'adventures', adventureId, 'chatConvos', id),
    { lastText, lastSenderName, lastSenderId, lastAt: serverTimestamp() });
}
export function deleteConvo(id) { return deleteDoc(_ref('chatConvos', id)); }

export function saveChatRead(uid, convoId, value) {
  return setDoc(_ref('chatReads', uid), { [convoId]: value }, { merge: true });
}
// convoId vide → efface l'indicateur.
export function writeTyping(uid, convoId) {
  return setDoc(_ref('chatTyping', uid), convoId ? { convoId, at: serverTimestamp() } : { convoId: '', at: 0 });
}
export function saveMemberProfiles(adventureId, patch) {
  return updateDoc(doc(db, 'adventures', adventureId), patch);
}
