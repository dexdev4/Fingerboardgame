// The field's shape and surface. The lane the cast walks on is dead flat (y = 0 for |z| ≤
// LANE_HALF, all the way along x); behind it the ploughed field swells gently and climbs towards
// the back, with a churchyard mound on the left, and in front it falls away a little so that
// nothing near the camera hides anyone's feet. The lane, the rows, the ruts and the rough verge
// in front are painted by the ground material; this file gives the heights, the mesh, the
// stubble on the ridges and the tussocks on the verge.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { smooth, lerp } from "./build.js";
import { FURROW } from "./shading.js";

/** Half the depth of the flat strip along z = 0. */
export const LANE_HALF = 1.3;
/** How far the ground mesh reaches (the paper-cut layers take over behind it). */
export const GROUND = { minX: -64, maxX: 64, minZ: -14.6, maxZ: 15 };

const swell = (x, z) => 0.5 * Math.sin(x * 0.31 + 1.3) * Math.cos(z * 0.27 + 0.4) + 0.3 * Math.sin(x * 0.83 + z * 0.55) + 0.2 * Math.cos(x * 1.7 - z * 1.1);

/** Height of the ground at (x, z) in metres; exactly 0 on the lane. */
export function heightAt(x, z) {
  const back = -z - LANE_HALF, front = z - LANE_HALF;
  if (back <= 0 && front <= 0) return 0;
  if (back > 0) {
    const ease = smooth(back / 2.5);
    const rise = 1.25 * smooth((back - 2) / 11.5) * (1 + 0.2 * swell(x * 0.5, z * 0.5));
    const mound = 0.75 * smooth((-x - 7.5) / 5) * smooth((back - 5) / 4) * (0.8 + 0.2 * Math.sin(x * 0.4));
    return ease * 0.07 * swell(x, z) + rise + mound;
  }
  return smooth(front / 2.5) * 0.05 * swell(x, z) - 0.4 * smooth((front - 0.4) / 6);
}

/** z of the crest of row number k at x (the same rows the ground material paints). */
export function ridgeZ(k, x) {
  return k * FURROW.spacing - FURROW.skew * x - FURROW.wave * Math.sin(FURROW.rate * x + 0.5);
}

/** Whether (x, z) is on the lane (with a margin), where nothing may grow or stand. */
export function onLane(x, z, margin = 0.25) {
  return Math.abs(z + 0.14 * Math.sin(x * 0.45) + 0.06 * Math.sin(x * 1.3 + 1)) < LANE_HALF + margin;
}

/** The ground mesh: a grid that is fine around the lane and coarse far away. */
export function buildGround() {
  const xs = [];
  for (let x = GROUND.minX; x < -30; x += 2.5) xs.push(x);
  for (let x = -30; x <= 30; x += 1) xs.push(x);
  for (let x = 31.5; x <= GROUND.maxX; x += 2.5) xs.push(x);
  const zs = [15, 11.5, 9, 7, 5.5, 4.4, 3.5, 2.8, 2.2, 1.7, LANE_HALF, 0, -LANE_HALF, -1.7, -2.2, -2.8, -3.5, -4.3, -5.2, -6.1, -7, -8, -9, -10, -11, -12, -13, -13.8, GROUND.minZ];
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3), colour = new Float32Array(nx * nz * 3);
  // The tint that turns the painted verge colour into the dark earth nearest the camera.
  const verge = new THREE.Color(PALETTE.ground.verge);
  const front = new THREE.Color(PALETTE.ground.front);
  front.setRGB(front.r / verge.r, front.g / verge.g, front.b / verge.b);
  const c = new THREE.Color();
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const x = xs[i], z = zs[j], k = (j * nx + i) * 3;
      pos[k] = x, pos[k + 1] = heightAt(x, z), pos[k + 2] = z;
      // A tint over the painted ground: blotches of lighter and darker earth, darker and
      // cooler towards the camera, a touch of moss on the churchyard mound.
      const blotch = 0.92 + 0.12 * Math.sin(x * 0.21 + z * 0.33) * Math.cos(x * 0.13 - z * 0.4);
      c.setRGB(blotch, blotch, blotch);
      c.lerp(front, smooth((z - 2.2) / 6.5));
      const mound = smooth((-x - 8) / 5) * smooth((-z - 6) / 4);
      c.r *= 1 - 0.12 * mound, c.b *= 1 - 0.06 * mound;
      colour[k] = c.r, colour[k + 1] = c.g, colour[k + 2] = c.b;
    }
  }
  const index = [];
  for (let j = 0; j < nz - 1; j++) {
    for (let i = 0; i < nx - 1; i++) {
      const a = j * nx + i, b = a + 1, d = a + nx, e = d + 1;
      index.push(a, b, d, b, e, d); // rows run from the camera backwards: wound to face up
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  g.setIndex(index);
  g.computeVertexNormals();
  return g;
}

/**
 * Stubble: tufts of cut stalks along the ridges, thick behind the lane and thinning out with
 * distance; `keep(x, z)` lets the stage leave clearings where props stand.
 */
export function plantStubble(strands, rand, { density = 1, keep } = {}) {
  const G = PALETTE.ground;
  const base = new THREE.Color(G.stubble), tip = new THREE.Color(G.straw), dark = new THREE.Color(G.furrow);
  const a = new THREE.Color(), b = new THREE.Color();
  for (let k = -28; k <= 18; k++) {
    for (let x = -30; x < 30; x += 0.36) {
      const xx = x + rand.range(-0.14, 0.14);
      const zz = ridgeZ(k, xx) + rand.range(-0.06, 0.06);
      if (zz < -11.5 || zz > 2.1) continue;
      const behind = zz < 0;
      // Thick near the lane's edge, sparser to the back; only a fringe in front (the verge
      // has tussocks of its own, see plantVerge).
      const chance = behind ? lerp(0.7, 0.18, smooth((-zz - 2) / 9)) : 0.4;
      if (rand() > chance * density || onLane(xx, zz, 0.12) || (keep && !keep(xx, zz))) continue;
      const y = heightAt(xx, zz);
      const tall = rand.range(0.09, 0.2) * (behind ? 1 : 1.25);
      // In front of the lane the stubble is nearly a silhouette.
      const shade = behind ? rand.range(0.75, 1.05) : rand.range(0.3, 0.5);
      a.copy(dark).lerp(base, 0.55).multiplyScalar(shade);
      b.copy(tip).multiplyScalar(shade);
      const blades = rand.int(3, 4);
      for (let i = 0; i < blades; i++) {
        const lean = rand.range(-0.07, 0.07);
        strands.blade(xx + rand.range(-0.05, 0.05), y - 0.01, zz + rand.range(-0.04, 0.04), lean, tall * rand.range(0.7, 1.1), 0, 0.028, a, b, 0.004);
      }
    }
  }
}

/**
 * Tussocks of dark grass on the unploughed verge in front of the lane, from its edge to well
 * in front of the cameras. They stay low (under the stroll camera's view of the cast's feet)
 * and darken towards the camera, so they frame the picture without catching the eye.
 */
export function plantVerge(strands, rand, { density = 1, keep } = {}) {
  const G = PALETTE.ground;
  const dark = new THREE.Color(G.weed), pale = new THREE.Color(G.stubble), straw = new THREE.Color(G.straw);
  const a = new THREE.Color(), b = new THREE.Color();
  const count = Math.round(700 * density);
  for (let i = 0; i < count; i++) {
    const zz = lerp(1.75, 11, rand() ** 1.6);
    const xx = rand.range(-34, 34);
    if (onLane(xx, zz, 0.3) || (keep && !keep(xx, zz))) continue;
    const y = heightAt(xx, zz);
    const near = smooth((zz - 2) / 6);
    const tall = rand.range(0.1, 0.26) * (1 - 0.35 * near);
    a.copy(dark).lerp(pale, rand.range(0.05, 0.3) * (1 - near)).multiplyScalar(rand.range(0.6, 1));
    b.copy(a).lerp(straw, rand.range(0.1, 0.45) * (1 - near));
    const blades = rand.int(4, 7);
    for (let k = 0; k < blades; k++) {
      const lean = rand.range(-0.12, 0.12);
      strands.blade(xx + rand.range(-0.08, 0.08), y - 0.01, zz + rand.range(-0.05, 0.05), lean, tall * rand.range(0.6, 1.15), 0, 0.03, a, b, 0.012 * tall * 4);
    }
  }
}
