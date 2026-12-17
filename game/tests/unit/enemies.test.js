// The Unburied (chars/enemies.js and assets/characters/laidout|thresher|gleaner.glb, sculpted by
// game/tools/characters/<key>.py on the kit _undead.py). The generic model checks (rig, weights,
// floor, shading tables) are in characters.test.js; this file checks what the combat design
// (section 8) and its build contract (section 3.1) ask of the placeholder zombies:
//   - the budget: at most 7,500 triangles, 3 primitives (body, gloss, glow), 2 extra bones
//     (Jaw plus at most one cloth spring)
//   - the info fields the game reads (posture, jaw, glow, alertEyes, anchors, blob shadow)
//   - mismatched eyes: the right pip's area is bigger than the left's
//   - the world's colour rules: no warm orange, linen at value 0.65 or less, nothing near-white,
//     pips corpse violet (never white or pale blue)
//   - the designed heights (within 3%), standing on the floor, and the rest stances (the Gleaner
//     prowls low, doubled over at the hips)
//   - the registry: its keys match the models and are greppable by game/android/build.sh

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CAST, figureFromModel } from "../../web/js/chars/cast.js";
import { restGlows, shadowKind } from "../../web/js/chars/dress.js";
import { ENEMIES, ENEMY_KEY, enemyEntry, makeEnemy } from "../../web/js/chars/enemies.js";
import { applyTestPose } from "../../web/js/chars/testposes.js";

const HERE = dirname(fileURLToPath(import.meta.url));
const DIR = join(HERE, "..", "..", "web", "assets", "characters");
const SRC = join(HERE, "..", "..", "web", "js", "chars", "enemies.js");

/** What the design gives each one (section 8.1): crown height, extra bones, body half-width. */
const DESIGN = {
  laidout: { height: 1.85, extras: ["Jaw", "ShroudHem"], halfWidth: 0.22 },
  thresher: { height: 1.65, extras: ["Jaw"], halfWidth: 0.35 },
  gleaner: { height: 1.7, extras: ["Jaw", "Scarf"], halfWidth: 0.4 },
};
const ALERT = { colours: ["#3d3560", "#5d4f93", "#7a68b4", "#8F78C8"], gains: [0.25, 0.4, 0.6, 0.8], blind: 0.1 };
const RIG_BONES = 22;

const TYPES = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const SIZES = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/** The parts of a GLB these checks need: json, joint names, primitives (positions, colours, pattern bytes, indices). */
function readModel(key) {
  const buf = readFileSync(join(DIR, `${key}.glb`));
  assert.equal(buf.readUInt32LE(0), 0x46546c67, `${key}: glTF magic`);
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  const bin = buf.subarray(20 + jsonLen + 8);
  const read = (i) => {
    const a = json.accessors[i], v = json.bufferViews[a.bufferView];
    const T = TYPES[a.componentType], n = SIZES[a.type];
    const start = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
    return new T(bin.buffer.slice(start, start + a.count * n * T.BYTES_PER_ELEMENT));
  };
  const joints = json.skins[0].joints.map((n) => json.nodes[n].name);
  const prims = json.meshes.flatMap((m) => m.primitives).map((p) => ({
    material: json.materials[p.material].name,
    pos: read(p.attributes.POSITION), col: read(p.attributes.COLOR_0), pat: read(p.attributes._PATTERN), index: read(p.indices),
  }));
  return { json, joints, prims, info: json.extras?.hollowHarvest || {} };
}

const srgb = (x) => (x <= 0.0031308 ? 12.92 * x : 1.055 * x ** (1 / 2.4) - 0.055);
/** Hue (degrees), saturation and value of an sRGB colour (0..1 each). */
function hsv([r, g, b]) {
  const max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min;
  let h = 0;
  if (d > 0) h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return { h: h * 60, s: max ? d / max : 0, v: max };
}
const hex = (s) => [1, 3, 5].map((i) => parseInt(s.slice(i, i + 2), 16) / 255);
/** A vertex colour (linear, normalised bytes in the GLB) in sRGB. */
const vertexColour = (col, v) => [0, 1, 2].map((k) => srgb(col[v * 4 + k] / 255));
/** Warm orange: the hero's flame owns it (hue 15-45 degrees, saturated). Very dark colours have no reliable hue. */
const orange = ({ h, s, v }) => h >= 15 && h <= 45 && s > 0.5 && v > 0.15;

const models = {};
const model = (key) => (models[key] ||= readModel(key));
const parsed = {};
async function gltfOf(key) {
  if (!parsed[key]) {
    const buf = readFileSync(join(DIR, `${key}.glb`));
    const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
    parsed[key] = { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} };
  }
  return parsed[key];
}

test("the registry: three kinds kept apart from the cast, each with its look and stand-in", async () => {
  assert.deepEqual(ENEMIES.map((e) => e.key), ["laidout", "thresher", "gleaner"]);
  for (const e of ENEMIES) {
    assert.ok(!CAST.some((c) => c.key === e.key), `${e.key} is not in CAST (the gallery and the stroll never see it)`);
    assert.equal(enemyEntry(e.key), e);
    assert.ok(e.name && e.profile, `${e.key}: name and profile`);
    assert.equal(e.rim, 0x7d86a8, `${e.key}: the cool rim`);
    assert.equal(e.rimPower, 0.45);
    assert.ok(Math.abs(e.standIn.height - DESIGN[e.key].height) < 1e-9, `${e.key}: the stand-in's height is the designed one`);
    assert.ok(Number.isInteger(e.standIn.tint), `${e.key}: stand-in tint`);
    assert.ok(existsSync(join(DIR, `${e.key}.glb`)), `${e.key}.glb is baked`);
  }
  assert.equal(enemyEntry("stook"), undefined);
  assert.ok(ENEMY_KEY < 0.7, "the zombies' key light is dimmer than the cast's");
  await assert.rejects(makeEnemy("stook"), /not one of the Unburied/);
  // game/android/build.sh greps `key: "..."` out of this file to decide whether the test puppet ships.
  const grepped = [...readFileSync(SRC, "utf8").matchAll(/key: "([a-z0-9_-]+)"/g)].map((m) => m[1]);
  assert.deepEqual(grepped, ENEMIES.map((e) => e.key), "build.sh finds exactly the registry's keys");
});

for (const { key } of ENEMIES) {
  const D = DESIGN[key];

  test(`${key}: the budget (triangles, primitives, extra bones)`, () => {
    const m = model(key);
    const tris = m.prims.reduce((t, p) => t + p.index.length / 3, 0);
    assert.ok(tris <= 7500, `${key}: ${tris} triangles (at most 7,500)`);
    assert.equal(tris, m.info.triangles, "info.triangles");
    assert.ok(m.prims.length <= 3, `${key}: ${m.prims.length} primitives (at most 3)`);
    assert.ok(m.prims.every((p) => ["body", "gloss", "glow"].includes(p.material)), `${key}: slots body, gloss, glow only`);
    assert.ok(m.prims.some((p) => p.material === "glow"), `${key}: the pips glow`);
    assert.deepEqual(m.joints.slice(RIG_BONES), D.extras, `${key}: extra bones`);
    assert.ok(m.joints.length - RIG_BONES <= 2, "at most two extras: the Jaw and one cloth spring");
  });

  test(`${key}: the info fields the game reads`, () => {
    const { info } = model(key);
    assert.equal(info.unburied, true);
    assert.equal(typeof info.posture, "object");
    for (const [bone, v] of Object.entries(info.posture)) if (Array.isArray(v)) assert.ok(v.length === 3 && v.every(Number.isFinite), `posture ${bone}`);
    const j = info.jaw;
    assert.equal(j.bone, "Jaw");
    for (const k of ["rest", "open", "before", "headBackFirst", "chatterHz"]) assert.ok(Number.isFinite(j[k]), `jaw.${k}`);
    // The one hinge that opens too far, and only once the head has tipped back.
    assert.ok(j.rest < j.before && j.before < j.open && j.open >= 60 && j.open <= 75, `jaw ${j.rest} < ${j.before} < ${j.open}`);
    assert.ok(j.headBackFirst > 0, "the head tips back first");
    assert.deepEqual(Object.keys(info.glow).sort(), ["pipL", "pipR"]);
    assert.notEqual(info.glow.pipL, info.glow.pipR);
    const a = info.alertEyes;
    assert.deepEqual(a.channels, ["pipL", "pipR"]);
    assert.deepEqual(a.colours, ALERT.colours);
    assert.deepEqual(a.gains, ALERT.gains);
    assert.equal(a.blind, ALERT.blind);
    for (const name of ["head", "chest", "handL", "handR"]) {
      assert.ok(info.anchors[name], `anchor ${name}`);
      assert.ok(model(key).joints.includes(info.anchors[name].bone), `anchor ${name} on a bone`);
    }
    assert.equal(info.anchors.handL.bone, "LeftHand");
    assert.equal(info.anchors.handR.bone, "RightHand");
    assert.equal(info.shadow, "blob");
    assert.equal(shadowKind(info), "blob");
    for (const k of ["height", "floor", "hips", "shading", "triangles", "bones"]) assert.ok(info[k] !== undefined, `info.${k}`);
    assert.equal(Object.keys(info.sockets || {}).length, 0, "no sockets");
    assert.equal(Object.keys(info.props || {}).length, 0, "no props");
    assert.equal(info.halfWidth, D.halfWidth, "the design's body half-width");
  });

  test(`${key}: the pips at rest are the unaware row, and the right one is bigger`, () => {
    const m = model(key);
    const rest = restGlows(m.info);
    for (const ch of ["pipL", "pipR"]) assert.deepEqual(rest[ch], { colour: ALERT.colours[0], mix: 1, gain: ALERT.gains[0] }, `${ch} at rest`);
    // Area per channel: the glow primitive's triangles, by the channel id in _PATTERN byte 3.
    const area = { [m.info.glow.pipL]: 0, [m.info.glow.pipR]: 0 };
    const glow = m.prims.find((p) => p.material === "glow");
    const P = (i) => new THREE.Vector3(glow.pos[i * 3], glow.pos[i * 3 + 1], glow.pos[i * 3 + 2]);
    const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
    for (let t = 0; t < glow.index.length; t += 3) {
      const [a, b, c] = [glow.index[t], glow.index[t + 1], glow.index[t + 2]];
      const ch = glow.pat[a * 4 + 3];
      assert.ok(ch in area, `glow triangle on a pip channel (${ch})`);
      area[ch] += e1.subVectors(P(b), P(a)).cross(e2.subVectors(P(c), P(a))).length() / 2;
    }
    const L = area[m.info.glow.pipL], R = area[m.info.glow.pipR];
    assert.ok(R > L * 1.15, `${key}: right pip ${(R * 1e4).toFixed(1)} cm² > left ${(L * 1e4).toFixed(1)} cm²`);
    // Corpse violet, never white or pale blue (the alertEyes controller recolours them in play).
    for (let v = 0; v < glow.col.length / 4; v++) {
      const c = hsv(vertexColour(glow.col, v));
      assert.ok(c.h >= 240 && c.h <= 290 && c.s >= 0.3 && c.v <= 0.85, `${key}: pip colour hue ${c.h.toFixed(0)} sat ${c.s.toFixed(2)} value ${c.v.toFixed(2)}`);
    }
  });

  test(`${key}: the world's colour rules (palette table and vertex colours)`, () => {
    const m = model(key);
    const pal = m.info.palette;
    assert.ok(pal && Object.keys(pal).length >= 4, "the palette table");
    for (const [name, c] of Object.entries(pal)) {
      assert.match(c, /^#[0-9A-Fa-f]{6}$/, `palette ${name}`);
      const x = hsv(hex(c));
      assert.ok(!orange(x), `${key}: ${name} ${c} is warm orange`);
      assert.ok(x.v <= 0.65, `${key}: ${name} ${c} value ${x.v.toFixed(2)} (nothing near-white)`);
      if (/linen/i.test(name)) assert.ok(x.v <= 0.65, `${key}: linen ${c} value ${x.v.toFixed(2)} over 0.65`);
    }
    if (pal.mould) assert.equal(pal.mould.toUpperCase(), "#8FA33A", "mould is bile green");
    assert.equal(pal.skin.toUpperCase(), key === "gleaner" ? "#66695A" : "#6B6E5E", "grave-clay skin");
    for (const p of m.prims.filter((q) => q.material !== "glow")) {
      let worst = 0, warm = 0;
      for (let v = 0; v < p.col.length / 4; v++) {
        const x = hsv(vertexColour(p.col, v));
        worst = Math.max(worst, x.v);
        if (orange(x)) warm++;
      }
      assert.equal(warm, 0, `${key} ${p.material}: ${warm} warm orange vertices`);
      assert.ok(worst <= 0.65, `${key} ${p.material}: brightest vertex value ${worst.toFixed(3)} (at most 0.65: no near-white beside the black sockets)`);
    }
  });

  test(`${key}: the designed height, standing on the floor`, () => {
    const m = model(key);
    let minY = Infinity, maxY = -Infinity;
    for (const p of m.prims) for (let i = 1; i < p.pos.length; i += 3) (minY = Math.min(minY, p.pos[i])), (maxY = Math.max(maxY, p.pos[i]));
    assert.ok(Math.abs(minY) < 0.003, `${key}: lowest point ${minY.toFixed(4)} m`);
    assert.ok(Math.abs(m.info.height - D.height) <= 0.03 * D.height, `${key}: height ${m.info.height} m vs ${D.height} (±3%)`);
    assert.ok(Math.abs(maxY - m.info.height) < 0.01, "info.height is the top of the mesh");
  });

  test(`${key}: a figure with the registry's look, and its rest stance`, async () => {
    const e = enemyEntry(key);
    // makeEnemy's options (it loads over the network; the test parses the file instead).
    const fig = figureFromModel(key, await gltfOf(key), { rim: e.rim, rimPower: e.rimPower, castShadow: false, innerLight: 0 });
    assert.equal(fig.fallback, false);
    assert.ok(fig.bones.Jaw, "a Jaw bone");
    assert.ok(fig.meshes.filter((x) => x.isMesh).length <= 3, "at most three draw calls");
    applyTestPose(THREE, fig, "rest");
    fig.root.updateMatrixWorld(true);
    const box = new THREE.Box3(), v = new THREE.Vector3();
    for (const mesh of fig.meshes) {
      if (!mesh.isSkinnedMesh) continue;
      const pos = mesh.geometry.attributes.position;
      for (let i = 0; i < pos.count; i += 3) box.expandByPoint(mesh.applyBoneTransform(i, v.fromBufferAttribute(pos, i)).applyMatrix4(mesh.matrixWorld));
    }
    assert.ok(box.min.y > -0.03, `${key}: the rest stance keeps the soles on the floor (${box.min.y.toFixed(3)})`);
    if (key === "gleaner") {
      // The arch: doubled over at the hips, the back at about 1.00 m prowling (the head lifted a
      // little above it to look ahead: 1.21 m at the bake).
      assert.ok(box.max.y < 1.25, `the Gleaner prowls low (top ${box.max.y.toFixed(2)} m)`);
      const chest = fig.bones.Spine2.getWorldPosition(new THREE.Vector3());
      const hips = fig.bones.Hips.getWorldPosition(new THREE.Vector3());
      assert.ok(chest.y < 1.0 && chest.z - hips.z > 0.25, `bent double: chest at ${chest.y.toFixed(2)} m, ${(chest.z - hips.z).toFixed(2)} m ahead of the hips`);
      const hand = fig.bones.LeftHand.getWorldPosition(new THREE.Vector3());
      assert.ok(hand.y < 0.35 && hand.z > hips.z + 0.25, `the long arms are forelegs (hand at ${hand.y.toFixed(2)} m)`);
    } else {
      assert.ok(box.max.y > 0.95 * D.height, `${key} stands upright (top ${box.max.y.toFixed(2)} m)`);
    }
  });
}
