// A short, deterministic animation for exporter tests: the rig waves, steps and turns,
// built directly from rotations (no solver), so exporters are tested in isolation.

import { qfromAxisAngle, qmul } from "../../web/js/motion/math.js";
import { BONE_INDEX, BONES } from "../../web/js/motion/skeleton.js";

export function sampleClip(frames = 48, fps = 30) {
  const local = [];
  const root = [];
  for (let f = 0; f < frames; f++) {
    const t = f / fps;
    const q = BONES.map(() => [0, 0, 0, 1]);
    const set = (name, value) => (q[BONE_INDEX[name]] = value);
    set("Hips", qfromAxisAngle([0, 1, 0], 0.6 * Math.sin(t * 2))); // turning
    set("Spine1", qfromAxisAngle([1, 0, 0], 0.2 * Math.sin(t * 3)));
    set("Head", qfromAxisAngle([0, 1, 0], 0.5 * Math.sin(t * 4)));
    set("LeftArm", qfromAxisAngle([0, 0, 1], 1.2 + 0.3 * Math.sin(t * 6))); // waving
    set("LeftForeArm", qfromAxisAngle([0, 1, 0], -1.0 - 0.6 * Math.sin(t * 6)));
    set("RightArm", qmul(qfromAxisAngle([0, 0, 1], -1.2), qfromAxisAngle([0, 1, 0], 0.4 * Math.sin(t * 3))));
    set("RightForeArm", qfromAxisAngle([0, -1, 0], 0.8));
    set("LeftHand", qfromAxisAngle([1, 0, 0], 0.5 * Math.sin(t * 5)));
    set("LeftUpLeg", qfromAxisAngle([1, 0, 0], -0.5 * Math.sin(t * 4)));
    set("LeftLeg", qfromAxisAngle([1, 0, 0], 0.6 * Math.max(0, Math.sin(t * 4))));
    set("RightUpLeg", qfromAxisAngle([1, 0, 0], 0.5 * Math.sin(t * 4)));
    set("RightLeg", qfromAxisAngle([1, 0, 0], 0.6 * Math.max(0, -Math.sin(t * 4))));
    set("RightFoot", qfromAxisAngle([1, 0, 0], -0.3 * Math.sin(t * 4)));
    local.push(q);
    root.push([0.4 * t, 0.95 + 0.03 * Math.sin(t * 8), 0.2 * t]);
  }
  return { fps, frameCount: frames, local, root };
}
