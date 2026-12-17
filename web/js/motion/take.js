// A take: one recorded or imported video turned into pose landmarks, plus the user's settings
// (trim, smoothing, root motion). The landmarks are kept raw so settings can be changed and
// re-solved at any time; the animation itself is always derived (solveTake).
//
// Stored per frame: 33 world landmarks (x, y, z), 33 image landmarks (x, y), 33 visibilities —
// packed into one Float32Array (NaN = no person detected in that frame) for compact saving.
//
// Two people: take.frames is person 1 (the one further left at the start) and take.others[0] is
// person 2, in the same format and on the same timeline. Settings are shared (trim, smoothing,
// movement, clean-up); a prompt tweak or blend can name one person (`who`: 0, 1) or apply to
// everyone (no `who`; tweaks that change timing always do, so the two stay in sync).

import { LANDMARK_COUNT, solveTake } from "./solver.js";
import { applyEdits } from "./edits.js";
import { applyCleanup } from "./cleanup.js";
import { limitClip } from "./limits.js";
import { STOCK, blendWithStock, buildStock, defaultBlend } from "./stock.js";

export const FLOATS_PER_FRAME = LANDMARK_COUNT * 6;

export const DEFAULT_SETTINGS = Object.freeze({
  smoothing: 0.5, root: "inplace", start: 0, end: null, visibleOnly: true,
  levelHips: false, levelShoulders: false, levelHead: false, footLock: true, humanLimits: true,
});

/** Last step: joints within human limits (settings.humanLimits), as tweaks or a blend can push past
 *  them. A captured clip without either was already limited when it was solved (limiting twice
 *  would squeeze the joints near their limits a little more), and stock clips stay within them. */
const finish = (clip, s, changed) => (s.humanLimits && changed ? limitClip(clip) : clip);

/** A new take from detection results (others: more people's frames, see above). */
export function createTake({ name, fps, width, height, duration, frames, others }) {
  const take = {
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
  if (others?.length) take.others = others;
  return take;
}

/** How many people the take follows (1 or 2). */
export function peopleCount(take) {
  return take.stock ? 1 : 1 + (take.others?.length || 0);
}

/** Person i's landmark frames (0 = person 1). */
export function personFrames(take, i = 0) {
  return i ? take.others?.[i - 1] || [] : take.frames;
}

const personTake = (take, i) => (i ? { ...take, frames: personFrames(take, i) } : take);

/**
 * A take made from a stock animation (stock.js) instead of a video: no landmarks, the clip is
 * generated from `take.stock` whenever it is solved. Empty frames keep the frame count (trim).
 */
export function createStockTake(key) {
  const def = STOCK[key];
  const clip = buildStock(key);
  return {
    ...createTake({ name: def.label, fps: clip.fps, width: 1, height: 1, duration: clip.frameCount / clip.fps,
      frames: Array.from({ length: clip.frameCount }, () => ({ world: null, image: null, vis: null })) }),
    stock: key,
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
  if (take.stock) {
    // Stock clips: generated, then trimmed; their steps already match their travel (no foot lock).
    const full = buildStock(take.stock, { root: s.root });
    const start = Math.max(0, Math.min(s.start || 0, full.frameCount - 1));
    const end = Math.max(start + 1, Math.min(s.end ?? full.frameCount, full.frameCount));
    const clip = { ...full, frameCount: end - start, local: full.local.slice(start, end), root: full.root.slice(start, end).map((r) => [r[0] - full.root[start][0], r[1], r[2] - full.root[start][2]]) };
    return finish(applyEdits(applyCleanup(clip, { ...s, footLock: false }), s.edits || []), s, !!s.edits?.length);
  }
  const n = peopleCount(take);
  const opts = { smoothing: s.smoothing, root: s.root, start: s.start, end: s.end ?? take.frames.length, visibleOnly: s.visibleOnly, humanLimits: s.humanLimits, place: n > 1 };
  const raw = Array.from({ length: n }, (_, i) => solveTake(personTake(take, i), opts));
  if (n === 1) return finishPerson(raw[0], s, 0, false);
  // Several people: one scene, each where they stood in the camera's view. clip.people[i] is
  // person i's clip (null if they're never seen in the trimmed range); the clip itself is the
  // first person seen, so code that knows only one person still works.
  placeScene(raw, s.root);
  const people = raw.map((clip, i) => (clip.frameCount ? finishPerson(clip, s, i, true) : null));
  const main = people.find(Boolean);
  return main ? { ...main, people } : finishPerson(raw[0], s, 0, false);
}

/** Blend, clean-up and the tweaks meant for person i (those without `who` apply to everyone). */
function finishPerson(clip, s, i, multi) {
  const edits = (s.edits || []).filter((e) => e.who === undefined || e.who === null || e.who === i);
  const blend = s.blend?.stock && (s.blend.who === undefined || s.blend.who === null || s.blend.who === i) ? s.blend : null;
  if (blend) {
    // Layered on a stock animation (settings.blend): some parts from the stock, the rest from the video.
    let blended = blendWithStock(clip, blend, { root: s.root });
    const stockRoot = (blend.parts || defaultBlend(blend.stock).parts).includes("root");
    if (stockRoot && multi && clip.root.length) {
      // The stock clip starts at the origin: start it where this person stands in the scene.
      const o = clip.root[0];
      blended = { ...blended, root: blended.root.map((r) => [r[0] + o[0], r[1], r[2] + o[2]]) };
    }
    return finish(applyEdits(applyCleanup(blended, { ...s, footLock: stockRoot ? false : s.footLock }), edits), s, true);
  }
  return finish(applyEdits(applyCleanup(clip, s), edits), s, edits.length > 0);
}

/**
 * Put several solved people in one scene (clips from solveTake with place: true, whose poses
 * are already turned into the camera's frame, see cameraFrame in solver.js): each stands where
 * they were in the camera's view, relative to the middle of the group (where they start when
 * following movement, where they stand on average in place).
 */
export function placeScene(clips, mode = "inplace") {
  const live = clips.filter((c) => c?.frameCount && c.place);
  if (!live.length) return clips;
  const mean = (a) => a.reduce((t, v) => t + v, 0) / a.length;
  const at = (c) => (mode === "track" ? [c.place.x[0], c.place.z[0]] : [mean(c.place.x), mean(c.place.z)]);
  const O = [mean(live.map((c) => at(c)[0])), mean(live.map((c) => at(c)[1]))];
  for (const c of live) {
    const [mx, mz] = at(c);
    for (let f = 0; f < c.frameCount; f++) {
      c.root[f] = mode === "track" ? [c.place.x[f] - O[0], c.root[f][1], c.place.z[f] - O[1]] : [mx - O[0], c.root[f][1], mz - O[1]];
    }
    delete c.place;
  }
  return clips;
}

/** Share of frames where the person (person i) was found (0..1). */
export function detectionRate(take, i = 0) {
  if (take.stock) return 1;
  const frames = personFrames(take, i);
  if (!frames.length) return 0;
  return frames.filter((f) => f.world).length / frames.length;
}

/** "0:07.4" style duration. */
export function formatSeconds(s) {
  const m = Math.floor(s / 60);
  return `${m}:${(s - m * 60).toFixed(1).padStart(4, "0")}`;
}
