// The cast: who they are, and loading their sculpted models (game/tools/bake_characters.py →
// assets/characters/<key>.glb). Every model is skinned to the same 22-bone humanoid rig as
// PocketMocap (so moves recorded there can drive them) plus up to 12 extra bones of its own
// (jaw, hat, coat flaps, cape, train, ears, tail, bell...). Posing every rig bone to the identity
// gives the T-pose. chars/dress.js gives a loaded model its look: materials, glows and the light
// inside at rest, props on their sockets, and its kind of shadow.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { dressFigure } from "./dress.js";

/**
 * The three playable characters, in order: the hero, then the two who follow him. Names, roles,
 * stories, abilities and heights follow game/docs/character-bible.md (section 3).
 *   key       model file assets/characters/<key>.glb and the name the rest of the code uses
 *             (profiles.js profileFor maps it to an animation profile)
 *   name, role, blurb, abilities[3]   what the cast gallery shows; `card` is the blurb in at
 *             most 190 characters (the same joke, fewer words) for short phone screens
 *   innerLight  how strongly the light inside them glows at rest (the hero's hearth flame lights
 *             his ribs; 0 = none): dress.setBounce's strength
 *   glow      rest settings for glow channels that the model's info does not give (dress.js
 *             restGlows): { channel: {colour, mix, gain} }. Woolgather's mood table did not
 *             survive his bake (the kit writes the channel ids over info.glow), so his calm eyes
 *             (#AEBB58 at 0.9) and the halo ring off (it is baked visible) are given here
 *   info      fields added to the model's info where the bake lost them (figureFromModel merges
 *             them in; the model's own fields win). Woolgather's `moods` (the eye colour per
 *             mood and when the halo shows) drive his eyes and halo in chars/acting.js
 *   profile   the animation personality (chars/profiles.js PROFILES key)
 *   rim       the moonlit rim light on the silhouette (0xRRGGBB)
 *   rimPower  its strength (default 0.55). Pomp's is cool and low: he is a ball, so much of him
 *             is at a grazing angle, and a pink rim washed his dough-pale face and cream
 *             waistcoat pink and outlined the whole dark ball in red; the red belongs to his
 *             collar's facings and the train's curl only (the bible: oxblood is his accent)
 *   stowSide  the stowed pole's sideways lean, degrees toward his left seen from the front
 *             (leanStowed). The bake leans it 9° toward his right, which from the front put the
 *             shaft straight out of the hat's crown like a mast; 14° to his left (on top of the
 *             18° back) brings it out beside the crown and away from the red-mitten side
 *   standIn   used only while the sculpted model is missing and the test puppet stands in:
 *             the designed height (m, the bible's top of the figure) it is scaled to and a
 *             tint, so the line-up still reads as three different people (tints stay off the
 *             night's blue-violet, or they melt into the mist)
 */
export const CAST = [
  {
    key: "stook",
    name: "Stook",
    role: "Scarecrow lamplighter · the hero",
    profile: "hero",
    blurb:
      "The valley's dead lamplighter, hung up as its scarecrow, who climbed down with the last hearth flame burning in his ribs to relight a country gone dark. Gentle, dutiful and still afraid of the dark. He never speaks: he clacks his jaw and tips his hat.",
    card: "The valley's dead lamplighter, hung up as its scarecrow, climbed down with the last hearth flame in his ribs to relight the dark. He never speaks: he clacks his jaw and tips his hat.",
    abilities: ["The Hearth-end", "Strike a Light", "Lamp-pole"],
    rim: 0xffb36b,
    innerLight: 1,
    stowSide: 14,
    standIn: { height: 1.82, tint: 0xfff0d2 },
  },
  {
    key: "pomp",
    name: "Pomp",
    role: "Acting Count Dwindle · support",
    profile: "vampire",
    blurb:
      "Pompiliu Ciorbă was the castle cook until a dying Count bit him in a hurry. Now he is drowning in a Dracula suit that waits for him to grow into it. Manners of a head waiter, the most dangerous thing in the valley. He cooks beetroot soup for everyone and eats nothing.",
    card: "The castle cook, bitten by a dying Count in a hurry, now drowning in a Dracula suit he has yet to grow into. Manners of a head waiter. He cooks beetroot soup for everyone and eats nothing.",
    abilities: ["Ladle and soup", "The suit carries him", "Full Height"],
    rim: 0xa9b4d4,
    rimPower: 0.24,
    standIn: { height: 1.08, tint: 0xe8b8b0 },
  },
  {
    key: "woolgather",
    name: "Old Woolgather",
    role: "Shepherd and wolf · support",
    profile: "werewolf",
    blurb:
      "A shepherd who woke up as the wolf and hung his lost flock's eleven bells on himself, so that nothing would ever again fail to hear him coming. Gentle, fastidious, forever apologising and forever hungry. He is still looking for Thistle, the twelfth ewe.",
    card: "A shepherd who woke up as the wolf and hung his lost flock's eleven bells on himself. Gentle, forever apologising, forever hungry, and still looking for Thistle, the twelfth ewe.",
    abilities: ["The Toll", "Beast of burden", "The Lull"],
    rim: 0xb8c4d8,
    glow: { eyes: { colour: "#AEBB58", mix: 1, gain: 0.9 }, halo: { gain: 0 } },
    info: {
      moods: {
        eyes: { calm: ["#AEBB58", 0.9], hungry: ["#D9E86E", 1.0], ashamed: ["#8C9548", 0.9], lull: ["#F2FFB0", 1.2] },
        halo: { calm: 0, stress: 1, lull: 1, colour: "#F2FFB0" },
      },
    },
    standIn: { height: 2.06, tint: 0xe6cfb4 },
  },
];

/** The CAST entry for a key (undefined for the test puppet and drafts). */
export const castEntry = (key) => CAST.find((c) => c.key === key);

/** The model every character falls back to while its own is missing. */
export const FALLBACK_MODEL = "dummy";

const cache = new Map();

/** Load a model file once (assets/characters/<key>.glb; draft = the quick bake in draft/). */
export function loadModel(key, { base = "", draft = false } = {}) {
  const url = `${base}assets/characters/${draft ? "draft/" : ""}${key}.glb`;
  if (!cache.has(url)) {
    cache.set(
      url,
      new Promise((resolve, reject) => {
        new GLTFLoader().load(url, (gltf) => resolve({ gltf, info: gltf.parser.json.extras?.hollowHarvest || {} }), undefined, reject);
      }),
    );
  }
  return cache.get(url);
}

/**
 * Make every skinned mesh of a figure share one Skeleton. GLTFLoader gives each primitive of a
 * skin its own Skeleton object (and SkeletonUtils.clone keeps them apart), so three.js would
 * compute and upload the same bone matrices once per material slot every frame. Meshes are only
 * rebound when they really use the same bones with the same inverse bind matrices.
 * @returns {number} how many skeletons the figure is left with
 */
export function shareSkeleton(root) {
  const kept = [];
  root.traverse((o) => {
    if (!o.isSkinnedMesh) return;
    const same = kept.find((k) => k.bones.length === o.skeleton.bones.length && k.bones.every((b, i) => b === o.skeleton.bones[i]) && k.boneInverses.every((m, i) => m.equals(o.skeleton.boneInverses[i])));
    if (!same) kept.push(o.skeleton);
    else if (same !== o.skeleton) o.bind(same, o.bindMatrix);
  });
  return kept.length;
}

/**
 * A posable figure: { key, root, bones: {name: Bone}, rest: {name: Vector3}, meshes, props, dress,
 * info, fallback }. `dress` drives its look (glow channels, inner light, earned patches, ground,
 * overlap dim, props between sockets, its shadow: see chars/dress.js); `props` are rigid meshes
 * on sockets or hanging from another prop. It starts in the T-pose (every bone rotation the
 * identity) with everything at rest (dress.rest(): glows and the light inside). Each call makes
 * its own copy, with one Skeleton for all its skinned meshes. Options: `castShadow` (default
 * true: shadow mode "map"; the game passes false and gives each figure the shadow its info asks
 * for: ui/troupe.js), `rim`, `rimPower`, `innerLight`, `glow` (default: the CAST entry's), `base`,
 * `draft`.
 * If the character's model file cannot be loaded, the test puppet (FALLBACK_MODEL) stands in
 * with a console warning, and `fallback` is true (`key` stays the character's own).
 */
export async function makeFigure(key, opts = {}) {
  let model, fallback = false;
  try {
    model = await loadModel(key, opts);
  } catch (err) {
    if (key === FALLBACK_MODEL) throw err;
    console.warn(`The Unlit Fallows: no model for "${key}" (${err?.message || err}); the "${FALLBACK_MODEL}" puppet stands in.`);
    model = await loadModel(FALLBACK_MODEL, { base: opts.base });
    fallback = true;
  }
  return figureFromModel(key, model, opts, fallback);
}

/**
 * The model's info with its stowed pole leaning `deg` degrees sideways (+ toward the figure's
 * left, +X, seen from the front), turned about the pole's foot in its belt loop so the foot stays
 * put; the lean back is kept. Turns the pole's stowed socket and its own socket; what hangs from
 * it (the tether) has its socket moved with the pole's nail but not turned, so hangFrom
 * counter-turns it and it still hangs plumb. A copy: the model's info is shared by every figure
 * made from it.
 */
export function leanStowed(info, deg) {
  const pole = info.pole;
  if (!pole?.sockets?.stowed || !info.sockets?.[pole.sockets.stowed]) return info;
  const names = new Set([pole.sockets.stowed, info.props?.pole?.socket]);
  const hung = new Set();
  for (const name of Object.keys(info.props || {})) if (info[name]?.parent === "pole") hung.add(info.props[name].socket);
  const base = info.sockets[pole.sockets.stowed];
  const q = new THREE.Quaternion().fromArray(base.quaternion);
  const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
  // Turning about +Z by a takes the front-view angle atan2(up.x, up.y) to that angle − a.
  const turn = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(up.x, up.y) - (deg * Math.PI) / 180);
  const foot = new THREE.Vector3().fromArray(pole.foot || [0, -0.5, 0]).applyQuaternion(q).add(new THREE.Vector3().fromArray(base.position));
  const sockets = { ...info.sockets };
  for (const name of [...names, ...hung]) {
    const s = sockets[name];
    if (!s || s.bone !== base.bone) continue;
    const p = new THREE.Vector3().fromArray(s.position).sub(foot).applyQuaternion(turn).add(foot);
    const q = names.has(name) ? turn.clone().multiply(new THREE.Quaternion().fromArray(s.quaternion)).toArray() : s.quaternion;
    sockets[name] = { ...s, position: p.toArray(), quaternion: q };
  }
  return { ...info, sockets };
}

/**
 * makeFigure's second half, for a model already loaded or parsed ({ gltf, info }: what
 * loadModel resolves to; the unit tests parse the GLB files in node and come in here).
 */
export function figureFromModel(key, model, opts = {}, fallback = false) {
  const { gltf } = model;
  const entry = castEntry(key);
  // What the bake lost, from the cast entry (only for the character's own model, never a stand-in).
  let info = !fallback && entry?.info ? { ...entry.info, ...model.info } : model.info;
  if (!fallback && entry?.stowSide !== undefined) info = leanStowed(info, entry.stowSide);
  const root = cloneSkinned(gltf.scene);
  shareSkeleton(root);
  const bones = {};
  const rest = {};
  root.traverse((o) => {
    if (o.isBone) {
      bones[o.name] = o;
      rest[o.name] = o.position.clone();
      o.quaternion.identity();
    }
  });
  // Materials (one shared uniform set), the look at rest, props on their sockets, shadow mode: chars/dress.js.
  const dress = dressFigure(root, info, bones, {
    rim: opts.rim ?? entry?.rim ?? 0x8fa3ff,
    rimPower: opts.rimPower ?? entry?.rimPower,
    castShadow: opts.castShadow ?? true,
    // A stand-in keeps only the cast's inner light (none for those without one) and its own
    // glows: the entry's glow table names the real model's channels.
    innerLight: opts.innerLight ?? (fallback ? entry?.innerLight ?? 0 : entry?.innerLight),
    glow: opts.glow ?? (fallback ? undefined : entry?.glow),
  });
  return { key, root, bones, rest, meshes: dress.meshes, props: dress.props, dress, info, fallback, head: measureHead(gltf, dress.meshes, bones) };
}

const heads = new WeakMap();
/**
 * The head as sculpted, in the Head bone's frame (metres, the bind pose): the drawn vertices skinned
 * mostly to Head or a bone under it (jaw, lids, ears, hat). `min`/`max` its box, `low` the lowest
 * vertex (the chin, or Woolgather's nose at the end of his muzzle), `top` the highest (the crown,
 * hat or ear tips), `front` the foremost (the snout). Measured once per model; null without a Head
 * bone. The gallery frames the face on it and the acting layer keeps Pomp's ladle off it.
 * @returns {{ min: number[], max: number[], low: number[], top: number[], front: number[] } | null}
 */
export function measureHead(gltf, meshes, bones) {
  if (heads.has(gltf)) return heads.get(gltf);
  const head = bones.Head;
  let out = null;
  if (head) {
    const under = new Set();
    head.traverse((o) => o.isBone && under.add(o));
    const m4 = new THREE.Matrix4(), v = new THREE.Vector3();
    const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity], low = [0, Infinity, 0], top = [0, -Infinity, 0], front = [0, 0, -Infinity];
    for (const m of meshes) {
      if (!m.isSkinnedMesh) continue;
      const bi = m.skeleton.bones.indexOf(head);
      if (bi < 0) continue;
      m4.multiplyMatrices(m.skeleton.boneInverses[bi], m.bindMatrix);
      const P = m.geometry.attributes.position, si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight;
      for (let i = 0; i < P.count; i++) {
        let best = 0, w = -1;
        for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > w) { w = sw.getComponent(i, k); best = si.getComponent(i, k); }
        if (!under.has(m.skeleton.bones[best])) continue;
        v.fromBufferAttribute(P, i).applyMatrix4(m4);
        for (let a = 0; a < 3; a++) {
          min[a] = Math.min(min[a], v.getComponent(a));
          max[a] = Math.max(max[a], v.getComponent(a));
        }
        if (v.y < low[1]) v.toArray(low);
        if (v.y > top[1]) v.toArray(top);
        if (v.z > front[2]) v.toArray(front);
      }
    }
    if (min[0] <= max[0]) out = { min, max, low, top, front };
  }
  heads.set(gltf, out);
  return out;
}
