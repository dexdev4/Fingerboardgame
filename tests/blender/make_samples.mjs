// Writes sample exports of a known animation, plus the expected world joint positions, for the
// Blender import check (validate_exports.py). Usage: node make_samples.mjs <outDir>

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import { BONES, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { exportBVH } from "../../web/js/export/bvh.js";
import { exportFBX } from "../../web/js/export/fbx.js";
import { exportGLB } from "../../web/js/export/gltf.js";
import { encodeGIF } from "../../web/js/export/gif.js";
import { sampleClip } from "../unit/sample_clip.js";

const out = process.argv[2];
mkdirSync(out, { recursive: true });
const clip = sampleClip(48, 30);
writeFileSync(join(out, "sample.fbx"), exportFBX(clip, { name: "Sample" }));
writeFileSync(join(out, "sample.glb"), exportGLB(clip, { name: "Sample" }));
writeFileSync(join(out, "sample.bvh"), exportBVH(clip));

// Expected joint positions (metres, our Y-up axes) at a few frames.
const frames = [0, 20, 47];
const expected = { fps: clip.fps, frameCount: clip.frameCount, frames: {} };
for (const f of frames) {
  const fk = forwardKinematics(clip.local[f], clip.root[f]);
  expected.frames[f] = Object.fromEntries(BONES.map(([name], b) => [name, fk.pos[b]]));
}
writeFileSync(join(out, "expected.json"), JSON.stringify(expected));

// A tiny GIF too (checked with Pillow).
const w = 32;
const h = 24;
const gifFrames = Array.from({ length: 6 }, (_, f) => {
  const px = new Uint8ClampedArray(w * h * 4);
  for (let i = 0; i < w * h; i++) px.set((i % w) > f * 4 && (i % w) < f * 4 + 8 ? [240, 140, 40, 255] : [30, 34, 48, 255], i * 4);
  return px;
});
writeFileSync(join(out, "sample.gif"), encodeGIF(gifFrames, w, h, 12));
console.log("samples written to", out);
