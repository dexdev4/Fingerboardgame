// The air of the place: mist that drifts on upright cards between everything, every soft
// light (lantern halos, the pools they throw on the ground, fireflies, the eyes in the tree) as
// one instanced draw, and a few bats looping round the moon. The mist and the lights are
// see-through and never write depth.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { rng } from "./build.js";
import { heightAt } from "./ground.js";
import { fogMaterial, glintMaterial, batMaterial, GLINT, col, displayCol } from "./shading.js";

// Mist cards from the far hills to the camera: z, half-width, opacity, drift (noise cells per
// second), noise cells per metre, and whether the low tier keeps it. Far ones (behind the
// ground) take the backdrop's mist colour and span `y`; the ones standing on the field hug it:
// their foot follows the ground, `h` metres high, so where they meet it there is no seam. The
// band right behind the lane is what lets the cast stand out from the props.
const CARDS = [
  { z: -76, y: [2, 11], half: 190, a: 0.45, drift: 0.006, cells: 0.03, low: false },
  { z: -64, y: [2, 9.5], half: 160, a: 0.42, drift: -0.007, cells: 0.035, low: true },
  { z: -48, y: [1.5, 8], half: 125, a: 0.45, drift: 0.009, cells: 0.04, low: false },
  { z: -32, y: [0.8, 6], half: 100, a: 0.45, drift: -0.011, cells: 0.05, low: true },
  { z: -20, y: [0.6, 4.5], half: 80, a: 0.45, drift: 0.014, cells: 0.07, low: true },
  { z: -12.6, h: 2.9, half: 60, a: 0.5, drift: -0.018, cells: 0.1, low: false },
  { z: -8.7, h: 2.4, half: 55, a: 0.42, drift: 0.022, cells: 0.12, low: true },
  { z: -5.3, h: 1.9, half: 50, a: 0.36, drift: -0.026, cells: 0.15, low: false },
  { z: -2.9, h: 1.35, half: 46, a: 0.3, drift: 0.03, cells: 0.19, low: true },
  { z: -1.6, h: 0.7, half: 44, a: 0.2, drift: -0.034, cells: 0.24, low: false },
  { z: 2.5, h: 0.4, half: 40, a: 0.14, drift: 0.04, cells: 0.26, low: false },
  { z: 5.5, h: 0.65, half: 40, a: 0.16, drift: -0.045, cells: 0.3, low: true },
];
const MIST_FOOT = 0.25; // metres over which a card on the field fades in above the ground

/** The mist cards as one mesh, ordered far to near so they blend correctly from the lane's side. */
export function buildFog(time, low) {
  const near = col(PALETTE.mist), far = col(PALETTE.flatsMist);
  const pos = [], uv = [], card = [], colour = [], index = [];
  let n = 0;
  for (const c of CARDS) {
    if (low && !c.low) continue;
    const onField = c.h !== undefined;
    const tint = onField ? near : far, a = low ? c.a * 1.25 : c.a;
    const foot = onField ? MIST_FOOT / c.h : 0.1;
    // Cards on the field are cut into strips whose feet follow the ground.
    const xs = [];
    if (onField) for (let x = -c.half; x <= c.half + 1e-6; x += Math.abs(x) < 30 ? 1 : 5) xs.push(Math.min(x, c.half));
    else xs.push(-c.half, c.half);
    for (const x of xs) {
      const y0 = onField ? heightAt(x, c.z) - 0.03 : c.y[0], y1 = onField ? y0 + c.h : c.y[1];
      for (const [y, v] of [[y0, 0], [y1, 1]]) {
        pos.push(x, y, c.z);
        uv.push((x + c.half) / (2 * c.half), v);
        card.push(a, c.drift, n * 7.31, c.cells);
        colour.push(tint.r, tint.g, tint.b, foot);
      }
    }
    const first = pos.length / 3 - xs.length * 2;
    for (let i = 0; i < xs.length - 1; i++) {
      const k = first + i * 2;
      index.push(k, k + 2, k + 3, k, k + 3, k + 1);
    }
    n++;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aUv", new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute("aCard", new THREE.Float32BufferAttribute(card, 4));
  g.setAttribute("aColor", new THREE.Float32BufferAttribute(colour, 4));
  g.setIndex(index);
  const mesh = new THREE.Mesh(g, fogMaterial(time));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1;
  return mesh;
}

/** Will-o'-wisps: bigger, slower green lights hanging over the field and the graves (x, z, height). */
const WISPS = [[-5.6, -6.4, 0.9], [7.4, -8.8, 1.2], [-15.2, -7.2, 1.0]];

/** Fireflies (and a few paler wisps over the graves, plus the will-o'-wisps) to add to a glint list. */
export function scatterFireflies(list, count) {
  const rand = rng(31337);
  const fly = displayCol(PALETTE.glow.firefly), wisp = displayCol(PALETTE.glow.wisp);
  for (let i = 0; i < count; i++) {
    const grave = i % 6 === 0;
    const x = grave ? rand.range(-24, -8) : rand.range(-22, 22);
    // Mostly out in the field behind the lane; a few near the camera.
    const z = grave ? rand.range(-11, -3.5) : rand() < 0.78 ? rand.range(-9.5, -1.8) : rand.range(1.6, 3.6);
    const size = grave ? rand.range(0.08, 0.12) : rand.range(0.05, 0.085);
    list.push({
      kind: GLINT.firefly, x, y: heightAt(x, z) + rand.range(0.3, grave ? 1.6 : 2.2), z, w: size, h: size,
      color: (grave ? wisp : fly).clone().multiplyScalar(grave ? 0.6 : rand.range(0.7, 1)), phase: rand.range(0, 10), flicker: 0, wander: rand.range(0.35, 0.85), sway: 0,
    });
  }
  for (const [x, z, h] of WISPS) {
    const size = rand.range(0.2, 0.26);
    list.push({ kind: GLINT.firefly, x, y: heightAt(x, z) + h, z, w: size, h: size, color: wisp.clone(), phase: rand.range(0, 10), flicker: 0, wander: 1.1, sway: 0 });
  }
}

/** All the glints in `list` (see props.js) as one instanced mesh. */
export function buildGlints(time, list) {
  const n = list.length;
  const pos = new Float32Array(n * 3), colour = new Float32Array(n * 3), size = new Float32Array(n * 2), anim = new Float32Array(n * 4), sway = new Float32Array(n * 2);
  list.forEach((s, i) => {
    pos.set([s.x, s.y, s.z], i * 3);
    colour.set([s.color.r, s.color.g, s.color.b], i * 3);
    size.set([s.w, s.h], i * 2);
    anim.set([s.phase, s.flicker, s.wander, s.kind], i * 4);
    sway.set([s.sway, s.phase], i * 2);
  });
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  g.setAttribute("iPos", new THREE.InstancedBufferAttribute(pos, 3));
  g.setAttribute("iColor", new THREE.InstancedBufferAttribute(colour, 3));
  g.setAttribute("iSize", new THREE.InstancedBufferAttribute(size, 2));
  g.setAttribute("iAnim", new THREE.InstancedBufferAttribute(anim, 4));
  g.setAttribute("iSway", new THREE.InstancedBufferAttribute(sway, 2));
  g.instanceCount = n;
  const material = glintMaterial(time);
  material.side = THREE.DoubleSide; // pools lie on the ground, wound either way
  const mesh = new THREE.Mesh(g, material);
  mesh.frustumCulled = false;
  mesh.renderOrder = 2;
  return mesh;
}

// One bat seen from the front, wings spread, in units of its half wingspan: the body, then the
// right wing (mirrored for the left). Each corner is [x, y, wingbeat share].
const BAT_BODY = [[0, 0.14, 0], [0.07, 0.01, 0], [0, -0.22, 0], [-0.07, 0.01, 0], [-0.06, 0.09, 0], [-0.02, 0.1, 0], [-0.05, 0.2, 0], [0.06, 0.09, 0], [0.02, 0.1, 0], [0.05, 0.2, 0]];
const BAT_BODY_TRIS = [0, 1, 2, 0, 2, 3, 4, 5, 6, 7, 8, 9];
// Shoulder, elbow, tip, then the scalloped trailing edge back to the body.
const BAT_WING = [[0.05, 0.05, 0.1], [0.45, 0.15, 0.5], [1, 0.07, 1], [0.78, -0.15, 0.85], [0.62, -0.04, 0.7], [0.44, -0.19, 0.5], [0.3, -0.07, 0.35], [0.16, -0.16, 0.2], [0.05, -0.08, 0.1]];
const BAT_WING_TRIS = [0, 1, 6, 1, 4, 6, 1, 2, 4, 2, 3, 4, 4, 5, 6, 6, 7, 8, 0, 6, 8];

/**
 * A few bats that loop round a point the stage keeps near the moon (bats.material.uniforms
 * .uCentre). One draw, 16 triangles a bat.
 */
export function buildBats(time, count) {
  const rand = rng(666);
  const pos = [], flap = [], bat = [];
  for (let i = 0; i < count; i++) {
    const params = [rand(), rand.range(0.16, 0.3) * rand.sign(), rand.range(5, 11), rand.range(0.42, 0.6)];
    const put = (corner, mirror) => {
      pos.push(mirror ? -corner[0] : corner[0], corner[1], 0);
      flap.push(corner[2]);
      bat.push(...params);
    };
    for (const k of BAT_BODY_TRIS) put(BAT_BODY[k], false);
    for (const mirror of [false, true]) for (const k of BAT_WING_TRIS) put(BAT_WING[k], mirror);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aFlap", new THREE.Float32BufferAttribute(flap, 1));
  g.setAttribute("aBat", new THREE.Float32BufferAttribute(bat, 4));
  const mesh = new THREE.Mesh(g, batMaterial(time, displayCol(PALETTE.bat)));
  mesh.frustumCulled = false;
  return mesh;
}
