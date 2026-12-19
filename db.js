// Thin IndexedDB wrapper — no dependencies. Draft 4 schema.
export const STORES = ['settings', 'episode_types', 'triggers', 'places', 'episodes'];

const DB_NAME = 'braillometre';
const DB_VERSION = 1;
export const TRASH_DAYS = 30;

let dbp = null;
let migrationP = null;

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

const placeKey = (label) => String(label ?? '').trim().replace(/\s+/g, ' ').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLocaleLowerCase();
const stablePlaceId = (key) => {
  let hash = 2166136261;
  for (const ch of key) { hash ^= ch.codePointAt(0); hash = Math.imul(hash, 16777619); }
  return `manual-place-${(hash >>> 0).toString(16).padStart(8, '0')}`;
};

/** Materialize legacy labels as reusable manual places, without deleting records. */
export async function migrateLegacyPlaces(data) {
  const places = [...(data.places ?? [])], episodes = [...(data.episodes ?? [])];
  const byLabel = new Map(), ids = new Set(places.map((p) => p.id));
  for (const place of places) { const key = placeKey(place.label); if (key && !byLabel.has(key)) byLabel.set(key, place); }
  const additions = [], updates = [];
  for (const episode of episodes) {
    if (episode.deleted_at) continue;
    const label = typeof episode.place_label === 'string' ? episode.place_label.trim().replace(/\s+/g, ' ') : '';
    const key = placeKey(label);
    if (episode.place_id || !label || key === 'juste cette fois') continue;
    let place = byLabel.get(key);
    if (!place) {
      const base = stablePlaceId(key); let id = base, suffix = 2;
      while (ids.has(id)) id = `${base}-${suffix++}`;
      place = { id, label, updated_at: episode.updated_at || new Date().toISOString() };
      ids.add(id); byLabel.set(key, place); places.push(place); additions.push(place);
    }
    // Re-read before writing so a concurrent edit with a newer place choice is not clobbered.
    const current = await get('episodes', episode.id);
    if (!current || current.place_id || placeKey(current.place_label) !== key || current.deleted_at) continue;
    const updated = { ...current, place_id: place.id };
    updates.push(updated); episode.place_id = place.id;
  }
  if (additions.length || updates.length) await putMany({ ...(additions.length ? { places: additions } : {}), ...(updates.length ? { episodes: updates } : {}) });
  return { ...data, places, episodes, migratedPlaces: additions.length };
}

export async function snapshot() {
  const [settings, episode_types, triggers, places, episodes] = await Promise.all([
    get('settings', 'main'), getAll('episode_types'), getAll('triggers'), getAll('places'), getAll('episodes'),
  ]);
  const data = { settings: settings ?? null, episode_types, triggers, places, episodes };
  migrationP = (migrationP ?? Promise.resolve()).then(() => migrateLegacyPlaces(data));
  try { return await migrationP; } finally { migrationP = null; }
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
