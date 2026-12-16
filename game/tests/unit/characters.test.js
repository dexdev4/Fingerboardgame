// The sculpted character models (game/web/assets/characters/*.glb, made by
// game/tools/bake_characters.py): every file must be a clean skinned mesh on the shared rig, so
// the game can pose any character with the same animation code.

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
const RIG = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder", "RightArm",
  "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"];
const PATTERNS = 16; // ids below this are known to the shader (render/materials.js)
const TYPES = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** Parse a GLB: { json, read(accessorIndex) → typed array, n components per element }. */
export function readGlb(path) {
  const buf = readFileSync(path);
  assert.equal(buf.readUInt32LE(0), 0x46546c67, "glTF magic");
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  const bin = buf.subarray(20 + jsonLen + 8);
  const read = (i) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView];
    const n = SIZES[a.type], T = TYPES[a.componentType];
    const start = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
    const copy = bin.buffer.slice(start, start + a.count * n * T.BYTES_PER_ELEMENT);
    return { data: new T(copy), n, count: a.count };
  };
  return { json, read };
}

/** Everything the tests need from one model, with the primitives joined. */
function load(file) {
  const { json, read } = readGlb(join(DIR, file));
  const skin = json.skins[0];
  const names = skin.joints.map((n) => json.nodes[n].name);
  const parent = names.map(() => -1);
  skin.joints.forEach((n, b) => (json.nodes[n].children || []).forEach((c) => (parent[skin.joints.indexOf(c)] = b)));
  const offs = skin.joints.map((n) => json.nodes[n].translation || [0, 0, 0]);
  const rest = offs.map(() => [0, 0, 0]); // T-pose joint positions (all rotations identity)
  names.forEach((_, b) => (rest[b] = parent[b] < 0 ? offs[b] : rest[parent[b]].map((v, k) => v + offs[b][k])));
  const ibm = read(skin.inverseBindMatrices).data;
  const prims = json.meshes[0].primitives.map((p) => ({
    material: json.materials[p.material].name,
    pos: read(p.attributes.POSITION), nrm: read(p.attributes.NORMAL), col: read(p.attributes.COLOR_0), pat: read(p.attributes._PATTERN),
    puv: read(p.attributes._PUV), ao: read(p.attributes._AO),
    joints: read(p.attributes.JOINTS_0), weights: read(p.attributes.WEIGHTS_0), index: read(p.indices),
  }));
  return { json, names, parent, rest, ibm, prims, info: json.extras?.hollowHarvest || {} };
}

/** A vertex's position with every bone at its T-pose (identity rotations): Σ w · (T_bone · IBM_bone · p). */
function tPose(m, prim, v) {
  const p = [prim.pos.data[v * 3], prim.pos.data[v * 3 + 1], prim.pos.data[v * 3 + 2]];
  const out = [0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const w = prim.weights.data[v * 4 + k] / 255;
    if (!w) continue;
    const b = prim.joints.data[v * 4 + k], M = m.ibm.subarray(b * 16, b * 16 + 16);
    for (let r = 0; r < 3; r++) out[r] += w * (M[r] * p[0] + M[4 + r] * p[1] + M[8 + r] * p[2] + M[12 + r] + m.rest[b][r]);
  }
  return out;
}

const files = readdirSync(DIR).filter((f) => f.endsWith(".glb"));
assert.ok(files.length > 0, "there are character models");

for (const file of files) {
  const key = file.replace(".glb", "");
  const m = load(file);

  test(`${key}: skinned to the shared rig`, () => {
    assert.deepEqual(m.names.slice(0, 22), RIG, "the first 22 joints are the rig, in order");
    assert.ok(m.names.length <= 30, `at most 8 extra bones (${m.names.slice(22).join(", ")})`);
    assert.equal(new Set(m.names).size, m.names.length, "bone names are unique");
    assert.deepEqual(m.info.bones, m.names, "extras list the bones");
    for (const [l, r] of [["LeftArm", "RightArm"], ["LeftForeArm", "RightForeArm"], ["LeftUpLeg", "RightUpLeg"], ["LeftLeg", "RightLeg"], ["LeftFoot", "RightFoot"]]) {
      const a = m.rest[m.names.indexOf(l)], b = m.rest[m.names.indexOf(r)];
      assert.ok(Math.abs(a[0] + b[0]) < 1e-4 && Math.abs(a[1] - b[1]) < 1e-4 && Math.abs(a[2] - b[2]) < 1e-4, `${l} mirrors ${r}`);
    }
    // T-pose: arm bones run straight out along ±X, leg bones straight down.
    const d = (a, b) => m.rest[m.names.indexOf(b)].map((v, k) => v - m.rest[m.names.indexOf(a)][k]);
    for (const [a, b] of [["LeftArm", "LeftForeArm"], ["LeftForeArm", "LeftHand"]]) {
      const v = d(a, b);
      assert.ok(v[0] > 0.05 && Math.abs(v[1]) < 1e-4 && Math.abs(v[2]) < 1e-4, `${a} points along +X`);
    }
    for (const [a, b] of [["LeftUpLeg", "LeftLeg"], ["LeftLeg", "LeftFoot"]]) {
      const v = d(a, b);
      assert.ok(v[1] < -0.05 && Math.abs(v[0]) < 1e-4 && Math.abs(v[2]) < 1e-4, `${a} points down`);
    }
  });

  test(`${key}: clean mesh data`, () => {
    let tris = 0;
    for (const p of m.prims) {
      assert.ok(["body", "gloss", "metal", "glow"].includes(p.material), `material slot ${p.material}`);
      assert.equal(p.index.count % 3, 0);
      tris += p.index.count / 3;
      let maxIndex = 0;
      for (const i of p.index.data) maxIndex = Math.max(maxIndex, i);
      assert.ok(maxIndex < p.pos.count, "indices in range");
      for (let v = 0; v < p.pos.count; v++) {
        let sum = 0;
        for (let k = 0; k < 4; k++) {
          const w = p.weights.data[v * 4 + k];
          sum += w;
          assert.ok(p.joints.data[v * 4 + k] < m.names.length, "joint index in range");
        }
        assert.equal(sum, 255, "weights sum to one");
        assert.ok(p.pat.data[v * 4] < PATTERNS, "known pattern id");
        const u = p.puv.data[v * 2], w = p.puv.data[v * 2 + 1];
        assert.ok((u === -1000 && w === -1000) || (Math.abs(u) < 20 && Math.abs(w) < 20), "surface coordinates in metres, or none");
        const n = Math.hypot(p.nrm.data[v * 3], p.nrm.data[v * 3 + 1], p.nrm.data[v * 3 + 2]);
        assert.ok(Math.abs(n - 1) < 0.02, "unit normals");
        for (let k = 0; k < 3; k++) assert.ok(Number.isFinite(p.pos.data[v * 3 + k]));
      }
    }
    for (const p of m.prims) {
      assert.equal(p.puv.count, p.pos.count, "_PUV per vertex");
      assert.equal(p.ao.count, p.pos.count, "_AO per vertex");
    }
    assert.equal(tris, m.info.triangles, "triangle count in the extras");
    assert.ok(tris <= 32000, `${tris} triangles: within the budget`);
  });

  test(`${key}: stands on the floor, centred, and the T-pose is the rig's`, () => {
    let minY = Infinity, maxY = -Infinity, minX = Infinity, maxX = -Infinity;
    const hand = { n: 0, y: 0, x: 0 }, li = m.names.indexOf("LeftHand");
    for (const p of m.prims) {
      for (let v = 0; v < p.pos.count; v++) {
        const y = p.pos.data[v * 3 + 1], x = p.pos.data[v * 3];
        minY = Math.min(minY, y); maxY = Math.max(maxY, y); minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        // Vertices that follow only the left hand: where are they in the T-pose?
        if (p.joints.data[v * 4] === li && p.weights.data[v * 4] > 250) {
          const t = tPose(m, p, v);
          hand.n++; hand.x += t[0]; hand.y += t[1];
        }
      }
    }
    assert.ok(Math.abs(minY) < 0.003, `lowest point at the floor (${minY.toFixed(4)})`);
    assert.ok(Math.abs(maxY - minY - m.info.height) < 0.01, "height in the extras");
    assert.ok(Math.abs(minX + maxX) < 0.25 * (maxX - minX), "centred on x = 0");
    assert.ok(hand.n > 10, "the left hand has rigid vertices");
    const hj = m.rest[li];
    // Sculpted in the A-pose but bound so that identity rotations give the T-pose: the hand's
    // vertices sit beside the hand joint (same height, further out), not down by the hip.
    assert.ok(Math.abs(hand.y / hand.n - hj[1]) < 0.08, `hand at shoulder height in the T-pose (${(hand.y / hand.n).toFixed(2)} vs ${hj[1].toFixed(2)})`);
    assert.ok(hand.x / hand.n > hj[0] - 0.02, "hand beyond the wrist along +X");
  });
}
