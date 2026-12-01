/*
 * Local database (IndexedDB inside the app). No server, works offline.
 * Every store here is a table that can be exported from Settings → Data.
 */
export const TABLES = ['cards', 'facets', 'reviews', 'sessions', 'events', 'drills', 'daily', 'sheets'] as const;
export type Table = (typeof TABLES)[number] | 'kv';

const NAME = 'major-sys';
const VERSION = 4; // 2: drills, 3: daily (Daily 3 picks), 4: sheets (Speed Numbers)
let dbp: Promise<IDBDatabase> | null = null;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export function openDb(): Promise<IDBDatabase> {
  if (dbp) return dbp;
  dbp = new Promise((res, rej) => {
    const r = indexedDB.open(NAME, VERSION);
    r.onupgradeneeded = () => {
      const db = r.result;
      if (!db.objectStoreNames.contains('cards')) db.createObjectStore('cards', { keyPath: 'n' });
      if (!db.objectStoreNames.contains('facets')) db.createObjectStore('facets', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('reviews')) db.createObjectStore('reviews', { keyPath: 'id', autoIncrement: true }).createIndex('ts', 'ts');
      if (!db.objectStoreNames.contains('sessions')) db.createObjectStore('sessions', { keyPath: 'id' });
      if (!db.objectStoreNames.contains('events')) db.createObjectStore('events', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'key' });
      if (!db.objectStoreNames.contains('drills')) db.createObjectStore('drills', { keyPath: 'id', autoIncrement: true });
      if (!db.objectStoreNames.contains('daily')) db.createObjectStore('daily', { keyPath: 'day' });
      if (!db.objectStoreNames.contains('sheets')) db.createObjectStore('sheets', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  return dbp;
}

export async function getAll<T>(t: Table): Promise<T[]> {
  const db = await openDb();
  return req(db.transaction(t).objectStore(t).getAll()) as Promise<T[]>;
}

export async function count(t: Table): Promise<number> {
  const db = await openDb();
  return req(db.transaction(t).objectStore(t).count());
}

/** Several writes in one atomic transaction. */
export async function write(ops: { t: Table; put?: unknown[]; add?: unknown[]; del?: IDBValidKey[]; clear?: boolean }[]): Promise<number[]> {
  const db = await openDb();
  const names = [...new Set(ops.map((o) => o.t))];
  const tx = db.transaction(names, 'readwrite');
  const ids: number[] = [];
  for (const o of ops) {
    const st = tx.objectStore(o.t);
    if (o.clear) st.clear();
    for (const k of o.del || []) st.delete(k);
    for (const v of o.put || []) st.put(v);
    for (const v of o.add || []) { const r = st.add(v); r.onsuccess = () => ids.push(r.result as number); }
  }
  return new Promise((res, rej) => {
    tx.oncomplete = () => res(ids);
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}

export async function getKV<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  const row = (await req(db.transaction('kv').objectStore('kv').get(key))) as { key: string; value: T } | undefined;
  return row?.value;
}

export function setKV(key: string, value: unknown) {
  return write([{ t: 'kv', put: [{ key, value }] }]);
}

/** Ask the browser not to evict our data under storage pressure. */
export async function persistStorage(): Promise<boolean> {
  try { return (await navigator.storage?.persist?.()) ?? false; } catch { return false; }
}
