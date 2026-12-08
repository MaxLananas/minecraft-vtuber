// Tiny IndexedDB key-value store (one database, one object store) for big blobs and
// strings that don't fit in localStorage's ~5 MB: background files, HD skins.
//
// Every operation settles: errors, aborted transactions (e.g. disk quota exceeded) and
// a database blocked by another tab all reject instead of leaving a promise hanging.
import { T } from './i18n.js';

const DB = 'mcvt', STORE = 'files', VERSION = 1;
const OPEN_TIMEOUT = 5000;

/** @returns {Promise<IDBDatabase>} */
function open() {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') { reject(new Error(T('The browser storage (IndexedDB) is not available'))); return; }
    const req = indexedDB.open(DB, VERSION);
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; reject(new Error(T('The browser storage (IndexedDB) did not open (another tab may be blocking it)'))); }, OPEN_TIMEOUT);
    req.onupgradeneeded = () => { if (!req.result.objectStoreNames.contains(STORE)) req.result.createObjectStore(STORE); };
    req.onsuccess = () => {
      clearTimeout(timer);
      const db = req.result;
      // Opened after we gave up: nobody will use or close this connection, so close it now
      // (an open connection would block a future upgrade of the database).
      if (timedOut) { db.close(); return; }
      db.onversionchange = () => db.close();   // let a newer version of the app upgrade
      resolve(db);
    };
    req.onerror = () => { clearTimeout(timer); reject(req.error ?? new Error(T('The browser storage (IndexedDB) could not be opened'))); };
    req.onblocked = () => { clearTimeout(timer); reject(new Error(T('The browser storage (IndexedDB) is blocked by another tab of this app'))); };
  });
}

/**
 * Run one request in a transaction; resolves with its result once the transaction
 * has committed.
 * @param {IDBTransactionMode} mode
 * @param {(s: IDBObjectStore) => IDBRequest} fn
 */
async function tx(mode, fn) {
  const db = await open();
  return new Promise((resolve, reject) => {
    let t;
    try { t = db.transaction(STORE, mode); } catch (e) { db.close(); reject(e); return; }
    const req = fn(t.objectStore(STORE));
    const fail = () => { reject(t.error ?? req?.error ?? new Error(T('Saving in the browser storage (IndexedDB) failed'))); db.close(); };
    t.oncomplete = () => { resolve(req?.result); db.close(); };
    t.onerror = fail;
    t.onabort = fail;   // quota exceeded and friends abort without an error event on some browsers
  });
}

/** @param {string} key @returns {Promise<any>} the value, or null when missing/unavailable */
export const idbGet = (key) => tx('readonly', (s) => s.get(key)).then((v) => v ?? null, () => null);
/** @param {string} key @param {any} value */
export const idbSet = (key, value) => tx('readwrite', (s) => s.put(value, key));
/** @param {string} key */
export const idbDelete = (key) => tx('readwrite', (s) => s.delete(key));
