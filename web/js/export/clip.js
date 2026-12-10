// Helpers shared by the exporters: per-bone Euler curves, frame times, and the scene scale.
//
// A "clip" is what the solver returns: { fps, frameCount, local: frames × bones × quat,
// root: frames × [x, y, z] metres }.

import { eulerContinuous, qtoEuler } from "../motion/math.js";
import { BONES } from "../motion/skeleton.js";

/**
 * Continuous Euler angle curves (degrees) for every bone, in the given order ("ZYX" for FBX,
 * "ZXY" for BVH). Returns curves[bone][frame] = [x, y, z].
 */
export function eulerCurves(clip, order) {
  return BONES.map((_, b) => {
    let prev = null;
    return clip.local.map((frame) => {
      prev = eulerContinuous(qtoEuler(frame[b], order), prev, order);
      return prev;
    });
  });
}

/** Clip length in seconds (time of the last frame). */
export const clipDuration = (clip) => Math.max(0, clip.frameCount - 1) / clip.fps;

/** A safe file/asset name. */
export function safeName(name) {
  return (name || "take").replace(/[^A-Za-z0-9_-]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 60) || "take";
}

/**
 * The people a clip holds, for the exporters: a clip with several people (clip.people, see
 * take.js) gives each person's clip, their index and a name prefix for their bones and meshes
 * ("Person2_LeftArm"); an ordinary clip is one person with no prefix.
 */
export function scenePeople(clip) {
  const all = clip.people ? clip.people.map((c, index) => (c?.frameCount ? { clip: c, index } : null)).filter(Boolean) : [];
  if (all.length <= 1) return [{ clip: all[0]?.clip || clip, index: all[0]?.index ?? 0, prefix: "" }];
  return all.map((p) => ({ ...p, prefix: `Person${p.index + 1}_` }));
}
