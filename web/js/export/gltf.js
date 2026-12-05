// glTF 2.0 binary (.glb) export: the rig as a node hierarchy, the mannequin as a skinned mesh,
// and the take as one animation (a rotation channel per bone + the Hips translation).
// Opens in Blender, Unity (glTFast), Unreal (glTF importer / Interchange), three.js and most
// web viewers. Units: metres, Y up, the character facing +Z (glTF's conventions).

import { BONES, OFFSETS, PARENT_INDEX, REST_POSITIONS } from "../motion/skeleton.js";
import { buildMannequin } from "./mannequin.js";
import { clipDuration, safeName } from "./clip.js";

const FLOAT = 5126;
const UNSIGNED_SHORT = 5123;
const UNSIGNED_INT = 5125;
const ARRAY_BUFFER = 34962;
const ELEMENT_ARRAY_BUFFER = 34963;

/** Collects binary data into 4-byte-aligned bufferViews and describes them as accessors. */
class BinBuilder {
  constructor(gltf) {
    this.gltf = gltf;
    this.chunks = [];
    this.length = 0;
  }

  view(typed, target) {
    const pad = (4 - (this.length % 4)) % 4;
    if (pad) {
      this.chunks.push(new Uint8Array(pad));
      this.length += pad;
    }
    const bytes = new Uint8Array(typed.buffer, typed.byteOffset, typed.byteLength);
    this.chunks.push(bytes);
    const view = { buffer: 0, byteOffset: this.length, byteLength: bytes.byteLength };
    if (target) view.target = target;
    this.length += bytes.byteLength;
    this.gltf.bufferViews.push(view);
    return this.gltf.bufferViews.length - 1;
  }

  accessor(typed, componentType, type, count, { target, minmax = false } = {}) {
    const acc = { bufferView: this.view(typed, target), componentType, count, type };
    if (minmax) {
      const n = { SCALAR: 1, VEC3: 3, VEC4: 4 }[type];
      const min = new Array(n).fill(Infinity);
      const max = new Array(n).fill(-Infinity);
      for (let i = 0; i < count; i++) {
        for (let c = 0; c < n; c++) {
          min[c] = Math.min(min[c], typed[i * n + c]);
          max[c] = Math.max(max[c], typed[i * n + c]);
        }
      }
      // Use the float32 values (what's actually stored) so validators agree exactly.
      acc.min = min.map((v) => Math.fround(v));
      acc.max = max.map((v) => Math.fround(v));
    }
    this.gltf.accessors.push(acc);
    return this.gltf.accessors.length - 1;
  }

  bytes() {
    const pad = (4 - (this.length % 4)) % 4;
    const out = new Uint8Array(this.length + pad);
    let o = 0;
    for (const c of this.chunks) {
      out.set(c, o);
      o += c.byteLength;
    }
    return out;
  }
}

/**
 * Export a solved clip as GLB bytes.
 * @param {object} clip  solver output
 * @param {object} opts  { name, color: [r, g, b] 0..1 shell colour (optional), mesh: include the mannequin (default true) }
 * @returns {Uint8Array}
 */
export function exportGLB(clip, opts = {}) {
  const name = safeName(opts.name);
  const color = opts.color || [0.85, 0.55, 0.25];
  const gltf = {
    asset: { version: "2.0", generator: "PocketMocap" },
    scene: 0,
    scenes: [{ name, nodes: [] }],
    nodes: [],
    accessors: [],
    bufferViews: [],
    buffers: [],
  };
  const bin = new BinBuilder(gltf);

  // Skeleton nodes (node index = bone index). Rest rotations are identity.
  for (let b = 0; b < BONES.length; b++) {
    const node = { name: BONES[b][0], translation: OFFSETS[b].slice() };
    const kids = PARENT_INDEX.map((p, i) => (p === b ? i : -1)).filter((i) => i >= 0);
    if (kids.length) node.children = kids;
    gltf.nodes.push(node);
  }
  gltf.scenes[0].nodes.push(0);

  if (opts.mesh !== false) {
    const m = buildMannequin();
    const nv = m.positions.length / 3;
    const pos = bin.accessor(new Float32Array(m.positions), FLOAT, "VEC3", nv, { target: ARRAY_BUFFER, minmax: true });
    const nor = bin.accessor(new Float32Array(m.normals), FLOAT, "VEC3", nv, { target: ARRAY_BUFFER });
    const jointsArr = new Uint16Array(nv * 4);
    const weightsArr = new Float32Array(nv * 4);
    for (let i = 0; i < nv; i++) {
      jointsArr[i * 4] = m.joints[i];
      weightsArr[i * 4] = 1;
    }
    const jnt = bin.accessor(jointsArr, UNSIGNED_SHORT, "VEC4", nv, { target: ARRAY_BUFFER });
    const wgt = bin.accessor(weightsArr, FLOAT, "VEC4", nv, { target: ARRAY_BUFFER });
    const big = nv > 65535;
    // One primitive per material slot (shell, joints, accent), all sharing the vertex data.
    const prims = m.groups.filter((g) => g.count).map((g) => {
      const part = m.indices.slice(g.start, g.start + g.count);
      const idx = bin.accessor(big ? new Uint32Array(part) : new Uint16Array(part), big ? UNSIGNED_INT : UNSIGNED_SHORT,
        "SCALAR", part.length, { target: ELEMENT_ARRAY_BUFFER });
      return { attributes: { POSITION: pos, NORMAL: nor, JOINTS_0: jnt, WEIGHTS_0: wgt }, indices: idx, material: g.material };
    });
    // Inverse bind matrices: rest world transforms are pure translations, so the inverse
    // just translates back (column-major 4×4).
    const ibm = new Float32Array(BONES.length * 16);
    for (let b = 0; b < BONES.length; b++) {
      const p = REST_POSITIONS[b];
      ibm.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, -p[0], -p[1], -p[2], 1], b * 16);
    }
    // Shell colour can be overridden (opts.color); joints and accents keep the house style.
    gltf.materials = m.materials.map((mat, i) => ({ name: `Mannequin_${mat.name}`,
      pbrMetallicRoughness: { baseColorFactor: [...(i === 0 && opts.color ? color : mat.color), 1], metallicFactor: mat.metalness, roughnessFactor: mat.roughness } }));
    gltf.meshes = [{ name: "Mannequin", primitives: prims }];
    gltf.skins = [{ name: "Armature", joints: BONES.map((_, b) => b), skeleton: 0,
      inverseBindMatrices: bin.accessor(ibm, FLOAT, "MAT4", BONES.length) }];
    gltf.nodes.push({ name: "Mannequin", mesh: 0, skin: 0 });
    gltf.scenes[0].nodes.push(gltf.nodes.length - 1);
  }

  if (clip.frameCount > 0) {
    const n = clip.frameCount;
    const times = new Float32Array(n);
    for (let f = 0; f < n; f++) times[f] = f / clip.fps;
    const input = bin.accessor(times, FLOAT, "SCALAR", n, { minmax: true });
    const samplers = [];
    const channels = [];
    for (let b = 0; b < BONES.length; b++) {
      const rot = new Float32Array(n * 4);
      for (let f = 0; f < n; f++) rot.set(clip.local[f][b], f * 4);
      samplers.push({ input, output: bin.accessor(rot, FLOAT, "VEC4", n), interpolation: "LINEAR" });
      channels.push({ sampler: samplers.length - 1, target: { node: b, path: "rotation" } });
    }
    const tr = new Float32Array(n * 3);
    for (let f = 0; f < n; f++) tr.set(clip.root[f], f * 3);
    samplers.push({ input, output: bin.accessor(tr, FLOAT, "VEC3", n), interpolation: "LINEAR" });
    channels.push({ sampler: samplers.length - 1, target: { node: 0, path: "translation" } });
    gltf.animations = [{ name, samplers, channels }];
    gltf.extras = { durationSeconds: clipDuration(clip), fps: clip.fps };
  }

  const binBytes = bin.bytes();
  gltf.buffers.push({ byteLength: binBytes.byteLength });
  return packGLB(gltf, binBytes);
}

/** GLB container: 12-byte header, JSON chunk (space padded), BIN chunk (zero padded). */
function packGLB(gltf, binBytes) {
  const json = new TextEncoder().encode(JSON.stringify(gltf));
  const jsonPad = (4 - (json.byteLength % 4)) % 4;
  const jsonLen = json.byteLength + jsonPad;
  const total = 12 + 8 + jsonLen + 8 + binBytes.byteLength;
  const out = new Uint8Array(total);
  const dv = new DataView(out.buffer);
  dv.setUint32(0, 0x46546c67, true); // "glTF"
  dv.setUint32(4, 2, true);
  dv.setUint32(8, total, true);
  dv.setUint32(12, jsonLen, true);
  dv.setUint32(16, 0x4e4f534a, true); // "JSON"
  out.set(json, 20);
  out.fill(0x20, 20 + json.byteLength, 20 + jsonLen);
  const b = 20 + jsonLen;
  dv.setUint32(b, binBytes.byteLength, true);
  dv.setUint32(b + 4, 0x004e4942, true); // "BIN\0"
  out.set(binBytes, b + 8);
  return out;
}
