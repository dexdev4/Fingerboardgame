// Preview characters for trying out animations: a human, a cat, a dog and an anime girl (plus the
// plain mannequin in mannequin.js, which is also what the file exports carry). They are
// artist-made models baked onto the app's 22-bone rig by tools/bake_avatars.py
// (web/assets/avatars/*.glb, credits in CREDITS.md next to them).
//
// Each GLB's skin IS the rig: joint b is rig bone b, its rest pose is the T-pose with identity
// local rotations, and extras.pocketmocap.joints gives the character's own joint positions. So a
// take plays on any character by copying local rotations; only the hips' travel is scaled to the
// character's leg length (see rootScale).

import * as THREE from "three";
import { BONE_INDEX as B, BONES, REST_HIPS_HEIGHT, REST_POSITIONS } from "../motion/skeleton.js";

export const AVATARS = {
  mannequin: { label: "Mannequin" },
  human: { label: "Human", file: "human.glb" },
  cat: { label: "Cat", file: "cat.glb" },
  dog: { label: "Dog", file: "dog.glb" },
  anime: { label: "Anime", file: "anime.glb" },
};

const BASE_URL = new URL("../../assets/avatars/", import.meta.url);

/** The rig's hip-to-ankle height (m), which the character's own leg length is compared with. */
const RIG_LEG = REST_POSITIONS[B.Hips][1] - REST_POSITIONS[B.LeftFoot][1];

/**
 * How to move a character's hips from a take's root: standing height maps to the character's
 * own hip height, and travel and drops scale with its leg length.
 */
export function rootScale(joints) {
  const hips = joints[B.Hips][1];
  const s = (hips - (joints[B.LeftFoot][1] + joints[B.RightFoot][1]) / 2) / RIG_LEG;
  return (root) => [root[0] * s, hips + (root[1] - REST_HIPS_HEIGHT) * s, root[2] * s];
}

// ---- GLB parsing (works in node too, for the tests) -----------------------------------------

const COMP = { 5121: Uint8Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const NCOMP = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };

/**
 * Parse a baked avatar GLB into three.js geometries plus plain material descriptions:
 * { joints, info, parts: [{ geometry, material: { name, color, map, normalMap, roughnessMap, ... } }] }
 * Texture fields hold the image bytes (Uint8Array, WebP); makeMaterial turns them into textures.
 */
export function parseAvatar(buffer) {
  const dv = new DataView(buffer);
  if (dv.getUint32(0, true) !== 0x46546c67) throw new Error("not a GLB file");
  const jsonLen = dv.getUint32(12, true);
  const j = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 20, jsonLen)));
  const binStart = 20 + jsonLen + 8;
  const view = (i) => {
    const bv = j.bufferViews[i];
    return new Uint8Array(buffer, binStart + (bv.byteOffset || 0), bv.byteLength);
  };
  const accessor = (i) => {
    const a = j.accessors[i];
    const T = COMP[a.componentType];
    const n = NCOMP[a.type];
    const bytes = view(a.bufferView);
    const arr = new T(bytes.buffer.slice(bytes.byteOffset + (a.byteOffset || 0), bytes.byteOffset + (a.byteOffset || 0) + a.count * n * T.BYTES_PER_ELEMENT));
    return { arr, n, normalized: !!a.normalized };
  };
  const image = (t) => {
    if (!t) return null;
    const tex = j.textures[t.index];
    const src = tex.source ?? tex.extensions?.EXT_texture_webp?.source;
    const im = j.images[src];
    return { bytes: view(im.bufferView), mime: im.mimeType };
  };
  const extras = j.extras?.pocketmocap || {};
  if (!extras.joints || extras.joints.length !== BONES.length) throw new Error("not a PocketMocap avatar");
  const parts = j.meshes[0].primitives.map((p) => {
    const g = new THREE.BufferGeometry();
    const attr = (name, key) => {
      if (p.attributes[name] === undefined) return;
      const { arr, n, normalized } = accessor(p.attributes[name]);
      g.setAttribute(key, new THREE.BufferAttribute(arr, n, normalized));
    };
    attr("POSITION", "position");
    attr("NORMAL", "normal");
    attr("TEXCOORD_0", "uv");
    attr("COLOR_0", "color");
    attr("JOINTS_0", "skinIndex");
    attr("WEIGHTS_0", "skinWeight");
    g.setIndex(new THREE.BufferAttribute(accessor(p.indices).arr, 1));
    const m = j.materials[p.material];
    const pbr = m.pbrMetallicRoughness || {};
    return {
      geometry: g,
      material: {
        name: m.name,
        color: pbr.baseColorFactor || [1, 1, 1, 1],
        roughness: pbr.roughnessFactor ?? 1,
        metalness: pbr.metallicFactor ?? 0,
        map: image(pbr.baseColorTexture),
        normalMap: image(m.normalTexture),
        roughnessMap: image(pbr.metallicRoughnessTexture),
        alpha: m.alphaMode || "OPAQUE",
        cutoff: m.alphaCutoff ?? 0.5,
        doubleSided: !!m.doubleSided,
        vertexColors: p.attributes.COLOR_0 !== undefined,
        ...(m.extras || {}),
      },
    };
  });
  return { joints: extras.joints, info: extras, parts };
}

// ---- materials (browser) --------------------------------------------------------------------

let toonRamp = null;

async function texture(img, srgb) {
  if (!img) return null;
  const bitmap = await createImageBitmap(new Blob([img.bytes], { type: img.mime }), { imageOrientation: "none", premultiplyAlpha: "none" });
  const t = new THREE.Texture(bitmap);
  t.flipY = false; // glTF texture coordinates
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

/** A three.js material from a parsed description (textures decoded asynchronously). */
async function makeMaterial(d) {
  const map = await texture(d.map, true);
  const common = {
    name: d.name,
    color: new THREE.Color().setRGB(d.color[0], d.color[1], d.color[2], THREE.SRGBColorSpace),
    map,
    vertexColors: d.vertexColors,
    side: d.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    transparent: d.alpha === "BLEND",
    depthWrite: d.alpha !== "BLEND",
    alphaTest: d.alpha === "MASK" ? d.cutoff : 0,
  };
  if (d.toon) {
    if (!toonRamp) {
      toonRamp = new THREE.DataTexture(new Uint8Array([178, 178, 178, 255, 222, 222, 222, 255, 255, 255, 255, 255]), 3, 1);
      toonRamp.minFilter = toonRamp.magFilter = THREE.NearestFilter;
      toonRamp.needsUpdate = true;
    }
    return new THREE.MeshToonMaterial({ ...common, gradientMap: toonRamp });
  }
  const m = new THREE.MeshPhysicalMaterial({
    ...common,
    roughness: d.roughness,
    metalness: d.metalness,
    normalMap: await texture(d.normalMap, false),
    roughnessMap: await texture(d.roughnessMap, false),
    clearcoat: d.clearcoat || 0,
    clearcoatRoughness: 0.1,
    sheen: d.sheen ? 1 : 0,
    sheenRoughness: 0.6,
    sheenColor: d.sheen ? new THREE.Color().setRGB(...d.sheen, THREE.SRGBColorSpace) : undefined,
  });
  return m;
}

/** An inverted-hull outline for toon parts: the same skinned mesh pushed out along its normals. */
function outlineOf(geometry, width, source) {
  const g = geometry.clone();
  const p = g.attributes.position, n = g.attributes.normal;
  for (let i = 0; i < p.count; i++) p.setXYZ(i, p.getX(i) + n.getX(i) * width, p.getY(i) + n.getY(i) * width, p.getZ(i) + n.getZ(i) * width);
  // Cut-out (alpha-masked) parts keep their holes in the outline too.
  const m = new THREE.MeshBasicMaterial({ color: 0x3a3040, side: THREE.BackSide, map: source.alphaTest ? source.map : null, alphaTest: source.alphaTest });
  m.toneMapped = false;
  return { geometry: g, material: m, renderOrder: -1 };
}

// ---- loading --------------------------------------------------------------------------------

const cache = new Map(); // key -> { joints, parts: [{ geometry, material, renderOrder }] }
const pending = new Map();

/** The loaded character, or null if it isn't loaded yet (call loadAvatar first). */
export function getAvatar(key) {
  return cache.get(key) || null;
}

/** Fetch, parse and prepare a character once; later calls return the same promise. */
export function loadAvatar(key) {
  const def = AVATARS[key];
  if (!def?.file) return Promise.resolve(null);
  if (cache.has(key)) return Promise.resolve(cache.get(key));
  if (!pending.has(key)) {
    pending.set(key, (async () => {
      const res = await fetch(new URL(def.file, BASE_URL));
      if (!res.ok) throw new Error(`couldn't load ${def.file} (${res.status})`);
      const parsed = parseAvatar(await res.arrayBuffer());
      const parts = [];
      for (const p of parsed.parts) {
        const material = await makeMaterial(p.material);
        parts.push({ geometry: p.geometry, material, renderOrder: p.material.order || 0 });
        if (p.material.outline) parts.push(outlineOf(p.geometry, p.material.outline, material));
      }
      const avatar = { joints: parsed.joints, parts };
      cache.set(key, avatar);
      return avatar;
    })().catch((e) => {
      pending.delete(key);
      throw e;
    }));
  }
  return pending.get(key);
}
