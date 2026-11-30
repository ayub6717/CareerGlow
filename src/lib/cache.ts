import type { DB } from '../types';

/** A copy of the last data loaded from the sheet, kept in this browser (IndexedDB) so the app can open instantly
 *  and refresh from Google Sheets in the background. One entry per spreadsheet. Best-effort: any failure = no cache. */
const DB_NAME = 'lifenest', STORE = 'snapshots', VERSION = 1;

function open(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('no indexedDB'));
    const r = indexedDB.open(DB_NAME, VERSION);
    r.onupgradeneeded = () => { if (!r.result.objectStoreNames.contains(STORE)) r.result.createObjectStore(STORE); };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}

export interface Snapshot { db: DB; savedAt: number }

export async function readSnapshot(key: string): Promise<Snapshot | null> {
  try {
    const idb = await open();
    return await new Promise((resolve) => {
      const g = idb.transaction(STORE, 'readonly').objectStore(STORE).get(key);
      g.onsuccess = () => resolve((g.result as Snapshot | undefined) ?? null);
      g.onerror = () => resolve(null);
    });
  } catch { return null; }
}

export async function writeSnapshot(key: string, db: DB): Promise<void> {
  try {
    const idb = await open();
    idb.transaction(STORE, 'readwrite').objectStore(STORE).put({ db, savedAt: Date.now() } satisfies Snapshot, key);
  } catch { /* storage full / private mode — just no cache */ }
}

export async function clearSnapshot(key: string): Promise<void> {
  try { const idb = await open(); idb.transaction(STORE, 'readwrite').objectStore(STORE).delete(key); } catch { /* ignore */ }
}
