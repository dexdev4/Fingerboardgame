// The sculpted character models (game/web/assets/characters/*.glb, made by
// game/tools/bake_characters.py): every file must be a clean skinned mesh on the shared rig, so
// the game can pose any character with the same animation code, plus its props (rigid meshes on
// sockets) and the shading tables the shader reads (render/materials.js).

import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
const RIG = ["Hips", "Spine", "Spine1", "Spine2", "Neck", "Head", "LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand", "RightShoulder", "RightArm",
  "RightForeArm", "RightHand", "LeftUpLeg", "LeftLeg", "LeftFoot", "LeftToeBase", "RightUpLeg", "RightLeg", "RightFoot", "RightToeBase"];
const MAX_REGIONS = 16, MAX_PALETTE = 32, MAX_SLOTS = 8, MAX_GLOW = 8, MAX_EXTRAS = 12; // render/materials.js, tools/sculpt.py
const BASES = 11, OVERLAYS = 3;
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
  // Props: unskinned meshes on root nodes of their own (extras.prop), in the prop's frame.
  const props = json.nodes.filter((n) => n.extras?.prop).map((n) => {
    const mesh = json.meshes[n.mesh];
    return {
      name: n.extras.prop, node: n, materials: mesh.primitives.map((p) => json.materials[p.material].name),
      skinned: mesh.primitives.some((p) => "JOINTS_0" in p.attributes) || "skin" in n,
      triangles: mesh.primitives.reduce((t, p) => t + json.accessors[p.indices].count / 3, 0),
    };
  });
  return { json, names, parent, rest, ibm, prims, props, info: json.extras?.hollowHarvest || {} };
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
    assert.ok(m.names.length <= 22 + MAX_EXTRAS, `at most ${MAX_EXTRAS} extra bones (${m.names.slice(22).join(", ")})`);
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
    const regions = m.info.shading.table.length, glows = Object.keys(m.info.glow || {}).length;
    for (const p of m.prims) {
      assert.ok(["body", "gloss", "metal", "glow", "shadow"].includes(p.material), `material slot ${p.material}`);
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
        assert.ok(p.pat.data[v * 4] < regions, "region id within the region table");
        assert.ok(p.pat.data[v * 4 + 2] <= 1, "flags: only the ground clamp");
        assert.ok(p.pat.data[v * 4 + 3] <= glows && (p.material === "glow" || p.pat.data[v * 4 + 3] === 0), "glow channels only on glowing parts");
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
    for (const p of m.props) tris += p.triangles;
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

  test(`${key}: shading tables`, () => {
    const sh = m.info.shading;
    assert.ok(sh && Array.isArray(sh.table) && sh.table.length >= 1 && sh.table.length <= MAX_REGIONS, "1 to 16 regions");
    assert.equal(sh.regions.length, sh.table.length, "a name per region");
    assert.ok(sh.palette.length <= MAX_PALETTE, "at most 32 palette colours");
    for (const c of sh.palette) assert.ok(c.length === 3 && c.every((x) => x >= 0 && x <= 1), "linear colours 0..1");
    const colour = (i) => i === -1 || (Number.isInteger(i) && i >= 0 && i < sh.palette.length);
    const slots = sh.slots || [];
    assert.ok(slots.length <= MAX_SLOTS, "at most 8 earned patches");
    let claimed = 0;
    sh.table.forEach((row, r) => {
      assert.equal(row.length, 16, `region ${sh.regions[r]}: 16 numbers`);
      assert.ok(row.every(Number.isFinite), "finite");
      const [base, overlay, scale] = row;
      assert.ok(Number.isInteger(base) && base >= 0 && base < BASES, `region ${sh.regions[r]}: known base`);
      assert.ok(Number.isInteger(overlay) && overlay >= 0 && overlay < OVERLAYS, `region ${sh.regions[r]}: known overlay`);
      assert.ok(scale > 0, "positive scale");
      assert.ok(colour(row[4]), "stripe colour");
      if (overlay === 1) {
        const [first, count] = [row[10], row[11]];
        assert.ok(count === 0 || colour(first), "patch tints");
        if (count > 0) for (let k = 0; k < count; k++) assert.ok(first + k < sh.palette.length, "patch tints in the palette");
        assert.ok(row[13] === 0 || (row[12] >= 0 && row[12] + row[13] <= slots.length), "earned patches in the slot table");
        claimed += row[13];
        assert.ok(colour(row[14]), "stitch colour");
      }
      if (overlay === 2) for (const k of [8, 9, 10]) assert.ok(colour(row[k]), "threadbare colours");
    });
    assert.equal(claimed, slots.length, "every earned patch belongs to one patchwork region");
    for (const s of slots) {
      assert.equal(s.length, 12, "12 numbers per earned patch");
      assert.ok(colour(s[3]) && s[3] >= 0, "patch tint in the palette");
      assert.ok(s[4] > 0 && s[5] > 0 && s[6] > 0 && s[7] >= 0, "patch size");
      assert.ok(Math.abs(Math.hypot(s[8], s[9], s[10], s[11]) - 1) < 1e-3, "unit quaternion");
    }
    if (m.info.glow) {
      const ch = Object.values(m.info.glow);
      assert.ok(ch.length < MAX_GLOW && new Set(ch).size === ch.length && ch.every((c) => c >= 1 && c < MAX_GLOW), "glow channels 1..7");
    }
    if (m.info.bounce) {
      assert.ok(m.info.bounce.radius > 0 && m.info.bounce.rest.length === 3 && m.info.bounce.colour.length === 3, "inner light");
    }
  });

  test(`${key}: props, sockets and anchors`, () => {
    const bone = (b) => m.names.includes(b);
    const sockets = m.info.sockets || {};
    for (const [name, s] of Object.entries(sockets)) {
      assert.ok(bone(s.bone), `socket ${name} on a rig bone`);
      assert.equal(s.position.length, 3);
      assert.ok(Math.abs(Math.hypot(...s.quaternion) - 1) < 1e-3, `socket ${name}: unit quaternion`);
    }
    for (const [name, a] of Object.entries(m.info.anchors || {})) {
      assert.equal(a.rest.length, 3, `anchor ${name}: rest position`);
      if (a.bone) assert.ok(bone(a.bone) && a.position.length === 3, `anchor ${name} on a rig bone`);
    }
    const props = m.info.props || {};
    assert.deepEqual(m.props.map((p) => p.name).sort(), Object.keys(props).sort(), "a mesh per prop");
    for (const p of m.props) {
      assert.ok(!p.skinned, `${p.name}: rigid, not skinned`);
      assert.ok(sockets[props[p.name].socket], `${p.name}: sits on a socket`);
      assert.equal(props[p.name].triangles, p.triangles, `${p.name}: triangle count`);
      assert.ok(p.materials.every((x) => ["body", "gloss", "metal", "glow"].includes(x)), `${p.name}: material slots`);
      assert.ok(m.json.scenes[0].nodes.includes(m.json.nodes.indexOf(p.node)), `${p.name}: a root node of the scene`);
    }
    assert.equal(m.json.meshes[0].primitives.every((p) => "JOINTS_0" in p.attributes), true, "mesh 0 is the skinned body");
    if (m.prims.some((p) => p.material === "shadow")) assert.equal(m.info.shadow, "proxy", "a shadow proxy is flagged");
  });

  // Stook's bo staff, from the file alone (tests/unit/staff.test.js checks it on the posed model).
  if (key === "stook") {
    test("stook: the bo staff slung on Spine2, the irons hidden on its foot, the sling and staff within budget", () => {
      const P = m.info.pole, S = m.info.sockets, tris = (name) => m.props.find((p) => p.name === name).triangles;
      assert.ok(P?.bo, "info.pole.bo: the bo staff's numbers");
      assert.equal(S[P.sockets.stowed].bone, "Spine2", "slung from the chest (the old lamp-pole hung on the hips)");
      assert.equal(S[m.info.props.pole.socket].bone, "Spine2", "and it starts there");
      assert.equal(S[P.sockets.held].bone, "RightHand", "held in the right hand");
      const length = Math.hypot(...P.tip.map((v, k) => v - P.foot[k]));
      assert.ok(Math.abs(length - 1.82) <= 0.01, `1.82 ± 0.01 m from the foot to the tip (${length.toFixed(3)})`);
      for (const k of ["gripRear", "gripFront", "hookThroat"]) assert.equal(P[k]?.length, 3, `info.pole.${k}`);
      const irons = m.info.irons;
      assert.ok(irons?.parent === "pole" && irons.hidden === true, "the irons ride on the staff, hidden until earned");
      assert.deepEqual(irons.at, P.foot, "on its foot end");
      assert.ok(tris("pole") <= 1550 && tris("irons") <= 300, `the staff ${tris("pole")} and the irons ${tris("irons")} triangles`);
      assert.ok(m.info.sling?.triangles > 0 && m.info.sling.triangles <= 300, `the sling's loops: ${m.info.sling?.triangles} triangles`);
      assert.ok(!m.info.pieces.includes("pole_loop"), "the old belt-back loop is gone");
      assert.ok(m.info.triangles <= 28400, `Stook: ${m.info.triangles} triangles`);
    });
  }
}
