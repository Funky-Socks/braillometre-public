// Thin IndexedDB wrapper — no dependencies. Draft 4 schema.
export const STORES = ['settings', 'episode_types', 'triggers', 'places', 'episodes'];

const DB_NAME = 'braillometre';
const DB_VERSION = 1;
export const TRASH_DAYS = 30;

let dbp = null;

export function openDb() {
  if (dbp) return dbp;
  dbp = new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const s of STORES) if (!db.objectStoreNames.contains(s)) db.createObjectStore(s, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => { dbp = null; reject(req.error); };
    req.onblocked = () => { dbp = null; reject(new Error('blocked')); };
  });
  return dbp;
}

function wrap(r) {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}
function done(tx) {
  return new Promise((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error);
    tx.onabort = () => rej(tx.error);
  });
}

export async function getAll(store) {
  const db = await openDb();
  return wrap(db.transaction(store).objectStore(store).getAll());
}
export async function get(store, id) {
  const db = await openDb();
  return wrap(db.transaction(store).objectStore(store).get(id));
}
export async function put(store, rec) {
  const db = await openDb();
  const out = { ...rec, updated_at: new Date().toISOString() };
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).put(out);
  await done(tx);
  return out;
}
export async function remove(store, id) {
  const db = await openDb();
  const tx = db.transaction(store, 'readwrite');
  tx.objectStore(store).delete(id);
  await done(tx);
}

/** Write many records across stores in one transaction (used by import). */
export async function putMany(records) {
  const db = await openDb();
  const names = Object.keys(records);
  if (!names.length) return;
  const tx = db.transaction(names, 'readwrite');
  try {
    for (const n of names) for (const r of records[n] ?? []) tx.objectStore(n).put(r);
  } catch (err) {
    // Do not allow writes queued before a malformed record/store to commit.
    try { tx.abort(); } catch { /* already finished */ }
    throw err;
  }
  await done(tx);
}

export async function snapshot() {
  const [settings, episode_types, triggers, places, episodes] = await Promise.all([
    get('settings', 'main'), getAll('episode_types'), getAll('triggers'), getAll('places'), getAll('episodes'),
  ]);
  return { settings: settings ?? null, episode_types, triggers, places, episodes };
}

/** « Tout effacer » — every store, trash included. */
export async function wipeAll() {
  const db = await openDb();
  const tx = db.transaction([...STORES], 'readwrite');
  for (const s of STORES) tx.objectStore(s).clear();
  await done(tx);
}

export const live = (e) => e.deleted_at === null;

export async function softDelete(id) {
  const e = await get('episodes', id);
  if (e) await put('episodes', { ...e, deleted_at: new Date().toISOString() });
}
export async function restore(id) {
  const e = await get('episodes', id);
  if (e) await put('episodes', { ...e, deleted_at: null });
}
export async function purgeTrash(now = new Date()) {
  const cutoff = now.getTime() - TRASH_DAYS * 86400000;
  const all = await getAll('episodes');
  const old = all.filter((e) => e.deleted_at && new Date(e.deleted_at).getTime() < cutoff);
  for (const e of old) await remove('episodes', e.id);
  return old.length;
}

export const uuid = () => crypto.randomUUID();
