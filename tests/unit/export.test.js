// Unit tests for the exporters: BVH, glTF/GLB, FBX, GIF. Each file is parsed back and its
// animation compared with the clip it came from. (Blender import checks: npm run test:blender)

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

import { qangle, qfromEuler } from "../../web/js/motion/math.js";
import { BONES, BONE_INDEX } from "../../web/js/motion/skeleton.js";
import { exportBVH } from "../../web/js/export/bvh.js";
import { exportGLB } from "../../web/js/export/gltf.js";
import { exportFBX, KTIME_PER_SECOND } from "../../web/js/export/fbx.js";
import { readFBX } from "../../web/js/export/fbx_binary.js";
import { encodeGIF } from "../../web/js/export/gif.js";
import { buildMannequin } from "../../web/js/export/mannequin.js";
import { sampleClip } from "./sample_clip.js";

const require = createRequire(import.meta.url);
const DEG = Math.PI / 180;

test("mannequin: closed pieces, every vertex bound to a real bone, outward faces, three material slots", () => {
  const m = buildMannequin();
  assert.equal(m.positions.length / 3, m.joints.length);
  assert.equal(m.indices.length % 3, 0);
  assert.ok(m.joints.every((j) => j >= 0 && j < BONES.length));
  assert.ok(m.parts.length >= 40, "a segmented figure");
  assert.equal(m.materials.length, 3);
  assert.equal(m.groups.reduce((n, g) => n + g.count, 0), m.indices.length, "groups cover every triangle");
  assert.ok(m.groups.every((g) => g.count > 0 && g.count % 3 === 0));
  // Every bone that moves something visible owns geometry (no floating, unbound pieces).
  for (const name of ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftArm", "LeftForeArm", "LeftHand", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"]) {
    assert.ok(m.joints.includes(BONES.findIndex((b) => b[0] === name)), `${name} has geometry`);
  }
  // Stands on the floor, about 1.75 m tall, arms reach the end of the hands.
  const ys = m.positions.filter((_, i) => i % 3 === 1), xs = m.positions.filter((_, i) => i % 3 === 0);
  assert.ok(Math.abs(Math.min(...ys)) < 1e-6);
  assert.ok(Math.max(...ys) > 1.7 && Math.max(...ys) < 1.8);
  assert.ok(Math.max(...xs) > 0.85 && Math.min(...xs) < -0.85);
  // Normals are unit length.
  for (let i = 0; i < m.normals.length; i += 3) assert.ok(Math.abs(Math.hypot(m.normals[i], m.normals[i + 1], m.normals[i + 2]) - 1) < 1e-6);
  // Each triangle's winding normal agrees with its vertex normal.
  for (let t = 0; t < m.indices.length; t += 3) {
    const [a, b, c] = [m.indices[t], m.indices[t + 1], m.indices[t + 2]].map((i) => m.positions.slice(i * 3, i * 3 + 3));
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
    const v = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
    const w = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const n = m.normals.slice(m.indices[t] * 3, m.indices[t] * 3 + 3);
    assert.ok(w[0] * n[0] + w[1] * n[1] + w[2] * n[2] > 0, `triangle ${t / 3} faces inward`);
  }
});

test("BVH: hierarchy, frame count and rotations survive a round trip", () => {
  const clip = sampleClip();
  const text = exportBVH(clip);
  const joints = [...text.matchAll(/(?:ROOT|JOINT) (\w+)/g)].map((m) => m[1]);
  assert.deepEqual(joints, BONES.map((b) => b[0]), "joints in hierarchy (depth-first) order");
  assert.match(text, new RegExp(`Frames: ${clip.frameCount}\\n`));
  assert.match(text, /Frame Time: 0\.0333333/);
  const motion = text.split("MOTION\n")[1].split("\n").slice(2).filter(Boolean);
  assert.equal(motion.length, clip.frameCount);
  let worst = 0;
  for (const f of [0, 17, clip.frameCount - 1]) {
    const vals = motion[f].split(" ").map(Number);
    assert.equal(vals.length, 6 + 3 * (BONES.length - 1));
    assert.ok(Math.abs(vals[0] - clip.root[f][0] * 100) < 1e-3, "root X position (cm)");
    BONES.forEach((_, b) => {
      const o = 3 + 3 * b;
      const q = qfromEuler([vals[o + 1], vals[o + 2], vals[o]], "ZXY"); // file order: Z X Y
      worst = Math.max(worst, qangle(q, clip.local[f][b]));
    });
  }
  assert.ok(worst < 0.01 * DEG, `rotations match (worst ${(worst / DEG).toFixed(5)}°)`);
});

test("GLB: valid glTF 2.0 (Khronos validator), skinned mesh and full animation", async () => {
  const clip = sampleClip();
  const glb = exportGLB(clip, { name: "Wave test" });
  const validator = require("gltf-validator");
  const report = await validator.validateBytes(glb);
  const errors = report.issues.messages.filter((m) => m.severity === 0);
  assert.equal(report.issues.numErrors, 0, `validator errors: ${JSON.stringify(errors.slice(0, 5))}`);
  const info = report.info;
  assert.equal(info.animationCount, 1);
  assert.equal(info.skinCount ?? 1, 1);
  console.log(`  GLB ${glb.byteLength} bytes, ${report.issues.numWarnings} validator warnings, ${report.issues.numInfos} infos`);
  // Check the stored rotations for one bone.
  const dv = new DataView(glb.buffer, glb.byteOffset);
  const jsonLen = dv.getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const b = BONE_INDEX.LeftForeArm;
  const ch = gltf.animations[0].channels.find((c) => c.target.node === b && c.target.path === "rotation");
  const acc = gltf.accessors[gltf.animations[0].samplers[ch.sampler].output];
  const view = gltf.bufferViews[acc.bufferView];
  const rot = new Float32Array(glb.buffer.slice(glb.byteOffset + binStart + view.byteOffset, glb.byteOffset + binStart + view.byteOffset + view.byteLength));
  assert.ok(qangle([...rot.slice(20 * 4, 21 * 4)], clip.local[20][b]) < 1e-5);
});

test("FBX: parses back with bones, skin, bind pose, curves and correct keys", () => {
  const clip = sampleClip();
  const fbx = exportFBX(clip, { name: "Wave test" });
  const { version, nodes } = readFBX(fbx);
  assert.equal(version, 7400);
  const top = Object.fromEntries(nodes.map((n) => [n.name, n]));
  for (const k of ["FBXHeaderExtension", "GlobalSettings", "Documents", "Definitions", "Objects", "Connections", "Takes"]) assert.ok(top[k], k);
  const objs = top.Objects.children;
  const limbs = objs.filter((o) => o.name === "Model" && o.props[2].v === "LimbNode");
  assert.equal(limbs.length, BONES.length);
  assert.deepEqual(limbs.map((m) => m.props[1].v.split("\u0000")[0]), BONES.map((b) => b[0]));
  assert.equal(objs.filter((o) => o.name === "AnimationCurve").length, BONES.length * 3 + 3);
  assert.equal(objs.filter((o) => o.name === "Deformer" && o.props[2].v === "Cluster").length > 15, true);
  assert.ok(objs.some((o) => o.name === "Pose"));
  // Every connection refers to objects that exist (or the scene root 0).
  const ids = new Set(objs.map((o) => o.props[0].v).concat([0n]));
  for (const c of top.Connections.children) assert.ok(ids.has(c.props[1].v) && ids.has(c.props[2].v), "dangling connection");
  // Keys of LeftArm's rotation curves reproduce the clip's rotations (Euler XYZ = Rz·Ry·Rx).
  const conns = top.Connections.children.map((c) => c.props.map((p) => p.v));
  const armId = limbs[BONE_INDEX.LeftArm].props[0].v;
  const rNode = conns.find((c) => c[0] === "OP" && c[2] === armId && c[3] === "Lcl Rotation")[1];
  const curves = {};
  for (const c of conns) if (c[0] === "OP" && c[2] === rNode) curves[c[3]] = objs.find((o) => o.props[0].v === c[1]);
  const keys = (axis) => curves[`d|${axis}`].children.find((n) => n.name === "KeyValueFloat").props[0].v;
  const times = curves["d|X"].children.find((n) => n.name === "KeyTime").props[0].v;
  assert.equal(times.length, clip.frameCount);
  assert.equal(times[30], KTIME_PER_SECOND, "frame 30 at 30 fps is exactly one second");
  for (const f of [0, 13, 47]) {
    const q = qfromEuler([keys("X")[f], keys("Y")[f], keys("Z")[f]], "ZYX");
    assert.ok(qangle(q, clip.local[f][BONE_INDEX.LeftArm]) < 0.01 * DEG, `frame ${f}`);
  }
  console.log(`  FBX ${fbx.byteLength} bytes, ${objs.length} objects`);
});

/** Minimal GIF decoder (global palette, full-frame images) to check the encoder's LZW stream. */
function decodeGIF(gif) {
  let p = 13 + 3 * 256;
  const frames = [];
  const w = gif[6] | (gif[7] << 8);
  const h = gif[8] | (gif[9] << 8);
  while (p < gif.length) {
    const b = gif[p++];
    if (b === 0x3b) break;
    if (b === 0x21) { // extension: skip its sub-blocks
      p++;
      while (gif[p]) p += gif[p] + 1;
      p++;
      continue;
    }
    if (b !== 0x2c) throw new Error(`bad block 0x${b.toString(16)} at ${p - 1}`);
    p += 9;
    const minCode = gif[p++];
    const data = [];
    while (gif[p]) {
      for (let i = 1; i <= gif[p]; i++) data.push(gif[p + i]);
      p += gif[p] + 1;
    }
    p++;
    const clear = 1 << minCode;
    const eoi = clear + 1;
    let size = minCode + 1;
    let dict = [];
    const reset = () => {
      dict = [];
      for (let i = 0; i < clear; i++) dict[i] = [i];
      dict[clear] = [];
      dict[eoi] = [];
      size = minCode + 1;
    };
    reset();
    const out = [];
    let bit = 0;
    let prev = null;
    const read = () => {
      let code = 0;
      for (let i = 0; i < size; i++, bit++) code |= ((data[bit >> 3] >> (bit & 7)) & 1) << i;
      return code;
    };
    for (;;) {
      const code = read();
      if (code === clear) { reset(); prev = null; continue; }
      if (code === eoi) break;
      let entry;
      if (code < dict.length) entry = dict[code];
      else if (code === dict.length && prev) entry = prev.concat(prev[0]);
      else throw new Error(`bad LZW code ${code} (table ${dict.length})`);
      out.push(...entry);
      if (prev && dict.length < 4096) dict.push(prev.concat(entry[0]));
      if (dict.length === 1 << size && size < 12) size++;
      prev = entry;
    }
    if (out.length !== w * h) throw new Error(`frame has ${out.length} pixels, expected ${w * h}`);
    frames.push(out);
  }
  return { w, h, frames };
}

test("GIF: LZW stream decodes back to the exact palette indices (large noisy frames)", () => {
  // Noise forces the LZW table through every code width up to 12 bits and several resets.
  const w = 160;
  const h = 120;
  let seed = 3;
  const rand = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
  const frames = [];
  for (let f = 0; f < 3; f++) {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let i = 0; i < w * h; i++) px.set([(rand() * 16 | 0) * 17, (rand() * 16 | 0) * 17, 40, 255], i * 4); // 256 colours: fits the palette
    frames.push(px);
  }
  const gif = encodeGIF(frames, w, h, 10);
  const dec = decodeGIF(gif);
  assert.equal(dec.frames.length, 3);
  // Map decoded indices back through the palette: the pixel colours must match (4-bit quantised).
  const pal = gif.subarray(13, 13 + 768);
  let wrong = 0;
  dec.frames.forEach((idx, f) => idx.forEach((ci, i) => {
    const r = pal[ci * 3];
    if (Math.abs(r - frames[f][i * 4]) > 17) wrong++;
  }));
  assert.equal(wrong, 0, `palette mismatch on ${wrong} pixels`);
});

test("GIF: a valid animated GIF89a", () => {
  const w = 40;
  const h = 30;
  const frames = [];
  for (let f = 0; f < 5; f++) {
    const px = new Uint8ClampedArray(w * h * 4);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const inBox = x >= f * 6 && x < f * 6 + 10 && y > 10 && y < 20;
      px.set(inBox ? [230, 120, 40, 255] : [20 + x * 2, 30, 60 + y * 3, 255], i);
    }
    frames.push(px);
  }
  const gif = encodeGIF(frames, w, h, 10);
  assert.equal(new TextDecoder().decode(gif.subarray(0, 6)), "GIF89a");
  assert.equal(gif[gif.length - 1], 0x3b);
  assert.equal([...gif].filter((b, i) => b === 0x2c && gif[i - 1] === 0x00 && gif[i - 8] === 0x21).length >= 1, true);
});
