// Corbeille de cet appareil. Les données lourdes ne sont relues que pour
// la restauration demandée. Aucun document ni observateur supplémentaire.
import { randomId } from './ids.js';
import { lsJson } from './local-storage.js';
export const RECOVERY_TTL = 7 * 86400000;
const NEXT_PURGE = 'grimorium:recovery:next';
const open = () => new Promise((resolve,reject) => {
  const req = indexedDB.open('grimorium-recovery',1);
  req.onupgradeneeded = () => {
    const meta = req.result.createObjectStore('meta',{keyPath:'key'});
    meta.createIndex('byScope','scope');
    meta.createIndex('byExpiry','expires');
    req.result.createObjectStore('data');
  };
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
  req.onblocked = () => reject(new Error('Corbeille ouverte dans un autre onglet.'));
});

async function transaction(fn) {
  const db = await open();
  try {
    return await new Promise((resolve,reject) => {
      const tx = db.transaction(['meta','data'],'readwrite');
      const meta = tx.objectStore('meta'), data = tx.objectStore('data');
      const remove = key => { meta.delete(key); data.delete(key); };
      const expired = meta.index('byExpiry').openKeyCursor(IDBKeyRange.upperBound(Date.now()));
      expired.onsuccess = () => {
        const cursor = expired.result;
        if (cursor) { remove(cursor.primaryKey); cursor.continue(); }
      };
      let value;
      let next;
      const active = meta.index('byExpiry').openKeyCursor(IDBKeyRange.lowerBound(Date.now(),true));
      active.onsuccess = () => { next = active.result?.key; };
      tx.oncomplete = () => {
        // Si un objet a été ajouté dans la même transaction, keepRecovery
        // complète le marqueur. Pas d'ouverture de base au démarrage sinon.
        lsJson.set(NEXT_PURGE,next || 0);
        resolve(value);
      };
      tx.onabort = () => reject(tx.error || new Error('Stockage local indisponible.'));
      try { fn({meta,data,remove,returnValue:v => { value = v; }}); }
      catch (error) { tx.abort(); reject(error); }
    });
  } finally { db.close(); }
}

export async function keepRecovery(scope, kind, title, payload) {
  const key = randomId(), at = Date.now();
  const entry = {key,scope,kind,title,at,expires:at+RECOVERY_TTL};
  await transaction(({meta,data}) => {
    data.add(payload,key);
    meta.add(entry);
  });
  const first = lsJson.get(NEXT_PURGE);
  if (!first || first > entry.expires) lsJson.set(NEXT_PURGE,entry.expires);
  return entry;
}

export async function expireRecovery() {
  const next = lsJson.get(NEXT_PURGE);
  if (next && next <= Date.now()) await transaction(() => undefined);
}

export const recoveryList = scope => transaction(({meta,returnValue}) => {
  const req = meta.index('byScope').getAll(scope);
  req.onsuccess = () => returnValue(req.result.filter(e => e.expires > Date.now()).sort((a,b) => b.at-a.at));
});

export const recoveryPayload = entry => transaction(({meta,data,returnValue}) => {
  const req = meta.get(entry.key);
  req.onsuccess = () => {
    if (req.result?.scope !== entry.scope || req.result.expires <= Date.now()) return;
    const get = data.get(entry.key);
    get.onsuccess = () => returnValue(get.result);
  };
});

export const forgetRecovery = entry => transaction(({meta,remove}) => {
  const req = meta.get(entry.key);
  req.onsuccess = () => { if (req.result?.scope === entry.scope) remove(entry.key); };
});
