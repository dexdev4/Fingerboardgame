// A take: one recorded or imported video turned into pose landmarks, plus the user's settings
// (trim, smoothing, root motion). The landmarks are kept raw so settings can be changed and
// re-solved at any time; the animation itself is always derived (solveTake).
//
// Stored per frame: 33 world landmarks (x, y, z), 33 image landmarks (x, y), 33 visibilities —
// packed into one Float32Array (NaN = no person detected in that frame) for compact saving.

import { LANDMARK_COUNT, solveTake } from "./solver.js";
import { applyEdits } from "./edits.js";
import { applyCleanup } from "./cleanup.js";

export const FLOATS_PER_FRAME = LANDMARK_COUNT * 6;

export const DEFAULT_SETTINGS = Object.freeze({
  smoothing: 0.5, root: "inplace", start: 0, end: null, visibleOnly: true,
  levelHips: false, levelShoulders: false, levelHead: false, footLock: true,
});

/** A new take from detection results. */
export function createTake({ name, fps, width, height, duration, frames }) {
  return {
    id: `take-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`,
    name: name || "New take",
    created: Date.now(),
    fps,
    width,
    height,
    aspect: width && height ? width / height : 1,
    duration,
    frames,
    settings: { ...DEFAULT_SETTINGS, end: frames.length, edits: [] },
  };
}

/** Frames → one Float32Array. */
export function packFrames(frames) {
  const out = new Float32Array(frames.length * FLOATS_PER_FRAME).fill(NaN);
  frames.forEach((f, i) => {
    if (!f.world) return;
    const o = i * FLOATS_PER_FRAME;
    for (let k = 0; k < LANDMARK_COUNT; k++) {
      out[o + k * 3] = f.world[k][0];
      out[o + k * 3 + 1] = f.world[k][1];
      out[o + k * 3 + 2] = f.world[k][2];
      out[o + LANDMARK_COUNT * 3 + k * 2] = f.image[k][0];
      out[o + LANDMARK_COUNT * 3 + k * 2 + 1] = f.image[k][1];
      out[o + LANDMARK_COUNT * 5 + k] = f.vis ? f.vis[k] : 1;
    }
  });
  return out;
}

/** One Float32Array → frames. */
export function unpackFrames(packed) {
  const n = Math.floor(packed.length / FLOATS_PER_FRAME);
  const frames = [];
  for (let i = 0; i < n; i++) {
    const o = i * FLOATS_PER_FRAME;
    if (Number.isNaN(packed[o])) {
      frames.push({ world: null, image: null, vis: null });
      continue;
    }
    const world = [];
    const image = [];
    const vis = [];
    for (let k = 0; k < LANDMARK_COUNT; k++) {
      world.push([packed[o + k * 3], packed[o + k * 3 + 1], packed[o + k * 3 + 2]]);
      image.push([packed[o + LANDMARK_COUNT * 3 + k * 2], packed[o + LANDMARK_COUNT * 3 + k * 2 + 1]]);
      vis.push(packed[o + LANDMARK_COUNT * 5 + k]);
    }
    frames.push({ world, image, vis });
  }
  return frames;
}

/**
 * Solve a take with its current settings (trim, smoothing, root motion), then apply the tweaks
 * from the prompt box (settings.edits, see edits.js). clip.source[f] = frame of the trimmed video
 * that clip frame f comes from (for the side-by-side preview).
 */
export function solveWithSettings(take) {
  const s = { ...DEFAULT_SETTINGS, ...take.settings };
  const clip = solveTake(take, { smoothing: s.smoothing, root: s.root, start: s.start, end: s.end ?? take.frames.length, visibleOnly: s.visibleOnly });
  return applyEdits(applyCleanup(clip, s), s.edits || []);
}

/** Share of frames where a person was found (0..1). */
export function detectionRate(take) {
  if (!take.frames.length) return 0;
  return take.frames.filter((f) => f.world).length / take.frames.length;
}

/** "0:07.4" style duration. */
export function formatSeconds(s) {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}
