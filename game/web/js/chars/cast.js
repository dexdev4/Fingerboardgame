// The cast: who they are, and loading their sculpted models (game/tools/bake_characters.py →
// assets/characters/*.glb). Every model is skinned to the same 22-bone humanoid rig as
// PocketMocap (so moves recorded there can drive them) plus a few extra bones of its own
// (jaw, cape, tail, crow). Posing every rig bone to the identity gives the T-pose.

import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { clone as cloneSkinned } from "three/addons/utils/SkeletonUtils.js";
import { characterMaterial, glowMaterial } from "../render/materials.js";

export const CAST = {
  rattlecrow: {
    name: "Rattlecrow",
    role: "The hero",
    file: "assets/characters/rattlecrow.glb",
    blurb:
      "A field skeleton stitched into an old scarecrow's clothes and stuffed with straw. When the harvest moon rose he climbed off his pole, and he has been looking for the farmer who planted him ever since. Lanky, brave and a little too curious. His crow, Pip, rides on his hat and never stops complaining.",
    traits: ["Lanky long jump", "Lantern light shows hidden paths", "Can throw his own head (and get it back)"],
    rim: 0xffb36b,
  },
  count: {
    name: "Count Dumpling",
    role: "Support",
    file: "assets/characters/count.glb",
    blurb:
      "A short, round vampire of the old Transylvanian school: tailcoat, medallion, a cape with a collar taller than he is. Terribly proud of his ancestry, terribly afraid of the dark, terribly fond of pie. He talks a big game and hides behind his cape when it matters, but he always comes back.",
    traits: ["Turns into a bat to glide", "Cape twirl knocks ghosts away", "Hypnotic stare freezes small foes"],
    rim: 0xff6b8a,
  },
  bramble: {
    name: "Brother Bramble",
    role: "Support",
    file: "assets/characters/bramble.glb",
    blurb:
      "A huge, gentle werewolf who has lived in a ruined chapel for a hundred years, wearing the same patched monk's robe. He gardens, hums hymns off-key and tries very hard not to howl. Strong enough to move a crypt door, soft enough to cry at sunsets.",
    traits: ["Shoves heavy blocks and gates", "Ground pound breaks rotten floors", "Howl scatters crows and bats"],
    rim: 0x9fd0ff,
  },
};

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
 * A posable figure: { key, root, bones: {name: Bone}, rest: {name: Vector3}, meshes, info }.
 * It starts in the T-pose (every bone rotation the identity). Each call makes its own copy.
 */
export async function makeFigure(key, opts = {}) {
  const { gltf, info } = await loadModel(key, opts);
  const root = cloneSkinned(gltf.scene);
  const bones = {};
  const rest = {};
  const meshes = [];
  const rim = opts.rim ?? CAST[key]?.rim ?? 0x8fa3ff;
  root.traverse((o) => {
    if (o.isBone) {
      bones[o.name] = o;
      rest[o.name] = o.position.clone();
      o.quaternion.identity();
    }
    if (o.isMesh) {
      o.frustumCulled = false; // the skinned pose leaves the bind-pose bounds
      o.castShadow = true;
      const name = o.material.name;
      o.userData.slot = name;
      o.material = name === "glow" ? glowMaterial() : characterMaterial(name, { rim });
      meshes.push(o);
    }
  });
  return { key, root, bones, rest, meshes, info };
}
