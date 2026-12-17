// Saved takes, in the browser's IndexedDB (on the phone: the app's private storage).
// Each record holds the take's metadata and settings, its packed landmarks, a thumbnail, and
// (if there's room) the source video so it can be shown beside the animation.

import { packFrames, unpackFrames } from "../motion/take.js";

const DB_NAME = "pocketmocap";
const STORE = "takes";
let dbPromise = null;

function db() {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, 1);
      req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "id" });
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }
  return dbPromise;
}

function run(mode, fn) {
  return db().then((d) => new Promise((resolve, reject) => {
    const tx = d.transaction(STORE, mode);
    const req = fn(tx.objectStore(STORE));
    tx.oncomplete = () => resolve(req && req.result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  }));
}

/** Save (insert or update) a take. Retries without the video if storage is short. */
export async function saveTake(take) {
  const { frames, others, video, ...meta } = take;
  const record = { ...meta, packed: packFrames(frames), video: video || null };
  if (others?.length) record.packedOthers = others.map(packFrames); // more people (take.js)
  try {
    await run("readwrite", (s) => s.put(record));
  } catch (e) {
    if (!record.video) throw e;
    record.video = null; // keep the motion even if the video doesn't fit
    await run("readwrite", (s) => s.put(record));
    return { videoDropped: true };
  }
  return { videoDropped: false };
}

/** All takes, newest first, without their landmarks (for the list). */
export async function listTakes() {
  const all = await run("readonly", (s) => s.getAll());
  return (all || [])
    .map(({ packed, packedOthers, video, ...meta }) => ({ ...meta, hasVideo: !!video, frameCount: packed ? packed.length / 198 : 0, people: 1 + (packedOthers?.length || 0) }))
    .sort((a, b) => b.created - a.created);
}

export async function loadTake(id) {
  const r = await run("readonly", (s) => s.get(id));
  if (!r) return null;
  const { packed, packedOthers, ...meta } = r;
  const take = { ...meta, frames: unpackFrames(packed) };
  if (packedOthers?.length) take.others = packedOthers.map(unpackFrames);
  return take;
}

export function deleteTake(id) {
  return run("readwrite", (s) => s.delete(id));
}
