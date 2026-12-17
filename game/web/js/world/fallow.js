// The first level's field, "The Last Field" (play/level.js LEVEL1), built on the stroll's set:
// the same sky, distance, ground, stubble and verge (world/stage.js), with this file's props in
// place of the stroll's. It reads the level's numbers, so every lamp, post, decoy, cover and
// barrier stands where the simulation has it:
//
//   x  -26 ... -19   The Post: the field gate at the lane's end, his own empty post (-24), Lamp A
//      -19 ... -10   Furrows: the painted sign, the low hedge in front of the lane (cover), a
//                    decoy, and a tall hedgerow behind whose shadow makes it the dark stretch
//      -10 ...  -2   The Dyke: a fence across the lane (-9) and an empty post (-5)
//       -2 ...   4   Lamp B, then the stile into the pen (4)
//        4 ...  16   The Threshing Floor: a pen of wattle hurdles, straw on the floor, the
//                    sleeper's bed (5.5), a decoy, and the gate that must be lifted (15)
//       16 ...  26   The Lych Path: a decoy, Lamp C (the end) and the lych-gate beyond it, with
//                    an iron shoe behind bars on its post (a teaser for the irons)
//
// Warm orange is the relit lamps' alone (character bible, section 4): no pumpkins, candles or
// lit lanterns stand in this field, and a lamp is dark iron with a cold wick until it is lit.
//
//   const fallow = buildFallow(c, LEVEL1, { low });   // adds the static props to the collectors
//   fallow.flames(time)        the lamps' flames: one InstancedMesh, an instance per lamp
//   fallow.gateMeshes(lit)     the gate's leaf and its drop-bar: two small meshes that move
//   fallow.bindGlints(attr)    the glint mesh's iColor attribute, so the lamps' halos follow them
//   fallow.setBeacon(i, k)     0 dead ... 1 lit (up to 1.5 for a flare): flame size, light, halos
//   fallow.setGate(open, lift) the leaf's swing 0..1 and, while shut, the bar lifted 0..1
//   fallow.beacons / .gate / .posts / .decoys / .spots   where things are, for the stage and play
//
// Nothing here allocates in setBeacon or setGate. Moving parts (the leaf and the bar) cast no
// shadow: the stage redraws its shadow map only when the shadow box moves.

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { STAFF } from "../chars/staff.js";
import { Batch, rng, place, plank, post, tube, slab, roughen, warp, footTint, smooth, lerp, clamp01 } from "./build.js";
import { heightAt } from "./ground.js";
import { GLINT } from "./shading.js";
import { COLOURS as C, glint, scarecrowPole, fence, fieldGate, stone, headstone, wall, bale, shock, weeds, deadTree, crow } from "./props.js";

const P = PALETTE;
const TAU = Math.PI * 2;
const at = (m, ...local) => m.clone().multiply(place(...local));
const shade = (colour, k) => colour.clone().multiplyScalar(k);
const mix = (a, b, t) => a.clone().lerp(b, t);

/** The hook on a level post takes his collar at the same height as the hook on his own planted staff. */
export const POST_HOOK = STAFF.length - STAFF.plantDepth - STAFF.hookBelowTip;

/** A relit lamp throws more light than the stroll's old lanterns (stage.js LAMP × this at k = 1). */
export const BEACON_POWER = 1.6;

/** The lamp: the flame's size (metres, at k = 1) and where its parts sit above the wick's tip. */
export const LAMP_FLAME = { height: 0.28, radius: 0.055, base: -0.025 };

/**
 * The gate across the lane at the level's gate barrier: skewed `skew` radians from square to the
 * lane (so the side camera sees its face), `height` tall. Its latch is a heavy drop-bar `bar`
 * metres long at `barY` on the side he comes from, pinned on the near (latch) post and lying in
 * a keeper on the leaf. Lifted, it turns up `barLift` about its pin (over the lane's middle it
 * rises about 0.35 m, out of the keeper); opening throws it up `barUp` more, where it stays, and
 * swings the leaf `swing` round its hinge on the far post, away from him, until it lies along
 * the back of the lane.
 */
export const GATE = { skew: 0.35, height: 1.4, barY: 1.0, bar: 2.05, barLift: 0.22, barUp: 0.68, swing: 1.42, half: 1.62 };

// What the level's props are made of. Things behind the lane stay lighter than Stook's darks
// (character bible: background silhouettes are lighter and hazier than his boots and sockets).
const MIST = new THREE.Color(P.mist);
const K = {
  lampIron: mix(C.iron, C.stone, 0.6),
  tin: mix(C.iron, C.stone, 0.62),
  shoe: mix(C.iron, C.stone, 0.22), // the irons: a dull blue-grey cold iron
  wick: mix(C.stubble, C.woodPale, 0.55),
  hedge: mix(C.moss, MIST, 0.35).multiplyScalar(1.35),
  hedgerow: mix(MIST, C.moss, 0.35).multiplyScalar(1.8),
  twig: mix(C.bark, C.woodPale, 0.35),
  yew: mix(C.weed, C.moss, 0.3).lerp(MIST, 0.2),
  smock: [C.rope.clone(), mix(C.woodPale, C.stubble, 0.3), mix(C.stubble, MIST, 0.3)],
  strawHead: mix(C.stubble, C.straw, 0.5),
  rag: mix(C.woodPale, C.rope, 0.3),
  paint: mix(C.stubble, C.woodPale, 0.4),
  roof: mix(C.stone, C.moss, 0.3).multiplyScalar(0.7),
  oak: mix(C.woodDark, C.woodPale, 0.55),
  wattle: mix(C.woodPale, C.stubble, 0.4),
};

// ---------------------------------------------------------------- the lamps

/**
 * A lamp standard: a stone foot, a tapered iron post with a ladder bar, and an open iron cage
 * (its glass long gone) round a burner whose cold wick tips at `lamp.height`. The flame is
 * not here (flames() draws them all); its halos, light pool, sparks and light source are, at
 * no strength until setBeacon lights them.
 */
function lampStandard(c, rand, L) {
  const { x, z } = L, y = heightAt(x, z), tip = y + L.height;
  const plate = tip - 0.13, cageTop = tip + 0.27, iron = K.lampIron;
  c.lit.add(plank(0.46, 0.2, 0.46, { rough: 0.02, seed: 3, taper: 0.12 }), place(x, y - 0.06, z, rand.range(-0.3, 0.3)), C.stone, { tint: footTint(y, y + 0.2, C.moss, 0.55) });
  c.lit.add(new THREE.CylinderGeometry(0.066, 0.078, 0.16, 6), place(x, y + 0.2, z), iron);
  c.lit.add(post(plate - y - 0.27, 0.05, 0.032, { radial: 6, rows: 2 }), place(x, y + 0.27, z), iron);
  c.lit.add(new THREE.CylinderGeometry(0.044, 0.044, 0.05, 6), place(x, y + 1.0, z), iron);
  // The ladder bar the lamplighter rested his ladder on, a little askew.
  c.lit.add(new THREE.BoxGeometry(0.5, 0.026, 0.026), place(x, plate - 0.3, z, 0, 0, rand.range(-0.06, 0.06)), iron);
  // The head: a bracket, the base plate, the burner and the wick, the cage, the cap.
  c.lit.add(new THREE.CylinderGeometry(0.15, 0.035, 0.12, 4), place(x, plate - 0.065, z, Math.PI / 4), iron);
  c.lit.add(new THREE.BoxGeometry(0.24, 0.022, 0.24), place(x, plate, z), iron);
  c.lit.add(new THREE.CylinderGeometry(0.034, 0.044, 0.07, 6), place(x, plate + 0.046, z), iron);
  const wickFoot = plate + 0.08;
  c.lit.add(new THREE.CylinderGeometry(0.006, 0.008, tip - wickFoot, 4), place(x, (tip + wickFoot) / 2, z), K.wick);
  c.lit.add(new THREE.BoxGeometry(0.013, 0.012, 0.013), place(x, tip, z), C.iron); // its charred end
  for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
    c.lit.add(tube([[x + sx * 0.1, plate, z + sz * 0.1], [x + sx * 0.125, cageTop, z + sz * 0.125]], 0.009, 4, 1), null, iron);
  }
  for (const [sx, sz] of [[0, -1], [0, 1], [-1, 0], [1, 0]]) {
    c.lit.add(new THREE.BoxGeometry(sx ? 0.018 : 0.27, 0.018, sz ? 0.018 : 0.27), place(x + sx * 0.125, cageTop, z + sz * 0.125), iron);
  }
  // One pane of sooted glass is left, at the back: the flame shows against it once lit.
  c.lit.add(new THREE.BoxGeometry(0.2, 0.3, 0.006), place(x, (plate + cageTop) / 2, z - 0.105, 0, 0.04, 0), shade(C.stone, 0.35));
  c.lit.add(new THREE.ConeGeometry(0.2, 0.15, 4), place(x, cageTop + 0.074, z, Math.PI / 4), iron);
  c.lit.add(new THREE.CylinderGeometry(0.022, 0.03, 0.07, 6), place(x, cageTop + 0.17, z), iron);
  c.lit.add(new THREE.SphereGeometry(0.028, 6, 4), place(x, cageTop + 0.22, z), iron);
  c.clear.push({ x, z, r: 0.45 });

  // What lighting it turns on (all at strength 0 until then): halos round the flame, its light
  // on the ground out to the lamp's radius (the safe zone), and sparks going up.
  const phase = x * 0.73;
  const glints = [];
  const add = (kind, gx, gy, gz, size, hex, opts) => {
    glints.push(c.glints.length);
    glint(c, kind, gx, gy, gz, size, hex, { phase, ...opts });
  };
  const fy = tip + 0.08;
  add(GLINT.halo, x, fy, z - 0.13, 1.15, P.glow.ember, { strength: 0.62, flicker: 0.16 });
  add(GLINT.halo, x, fy, z - 0.09, 0.32, P.glow.candle, { strength: 0.42, flicker: 0.1 });
  add(GLINT.pool, x, y + 0.03, z + 0.5, L.radius, P.glow.ember, { strength: 0.13, flicker: 0.1, height: 2.6 });
  for (let i = 0; i < 3; i++) add(GLINT.ember, x + rand.range(-0.03, 0.03), tip + 0.16, z + rand.range(-0.03, 0.03), 0.014, P.glow.ember, { strength: 1.1, phase: phase + i * 0.37, wander: rand.range(0.35, 0.6) });
  const source = { x, y: fy, z: z + 0.06, sway: 0, phase, candle: 0.24, power: 0 };
  c.sources.push(source);
  return { flame: new THREE.Vector3(x, tip + LAMP_FLAME.base, z), glints, source };
}

/** The flame's shape: a lathed teardrop from the wick up, hottest a little above its foot. */
function flameGeometry() {
  const { height: h, radius: r } = LAMP_FLAME;
  const profile = [[0, 0], [0.55, 0.05], [0.92, 0.17], [1, 0.32], [0.82, 0.52], [0.5, 0.74], [0.2, 0.9], [0, 1]];
  const g = new THREE.LatheGeometry(profile.map(([a, b]) => new THREE.Vector2(a * r, b * h)), 9);
  const ember = new THREE.Color(P.glow.ember), candle = new THREE.Color(P.glow.candle), hot = new THREE.Color(P.glow.hot);
  const pos = g.attributes.position, colour = new Float32Array(pos.count * 3), col = new THREE.Color();
  for (let i = 0; i < pos.count; i++) {
    const u = pos.getY(i) / h;
    // Ember at the root, a small hot heart, tallow in the body, ember again towards the tip.
    if (u < 0.1) col.copy(ember).lerp(hot, 0.6 * smooth(u / 0.1));
    else if (u < 0.3) col.copy(ember).lerp(hot, 0.6).lerp(candle, smooth((u - 0.1) / 0.2));
    else col.copy(candle).lerp(ember, smooth((u - 0.3) / 0.4));
    colour.set([col.r, col.g, col.b], i * 3);
  }
  g.deleteAttribute("uv");
  g.deleteAttribute("normal");
  g.setAttribute("color", new THREE.BufferAttribute(colour, 3));
  return g;
}

/**
 * Unlit, flickering, licking at the tip: the glow material's way of drawing (display colours
 * straight out, no tone mapping) for an instanced mesh, each instance with its own phase.
 */
export function flameMaterial(time) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: time },
    vertexShader: /* glsl */ `
      attribute vec3 color;
      attribute float iPhase;
      uniform float uTime;
      varying vec3 vColor;
      void main() {
        float f = (0.5 + 0.5 * sin(uTime * 9.0 + iPhase * 5.0)) * (0.6 + 0.4 * sin(uTime * 23.0 + iPhase * 11.0));
        vec3 p = position;
        float lick = clamp(p.y / ${LAMP_FLAME.height.toFixed(3)}, 0.0, 1.0);
        lick *= lick;
        p.x += lick * (0.014 * sin(uTime * 6.3 + iPhase * 7.0) + 0.006 * sin(uTime * 17.0 + iPhase));
        p.z += lick * 0.008 * cos(uTime * 4.7 + iPhase * 3.0);
        p.y *= 1.0 - 0.14 * f;
        vColor = color * (1.0 - 0.16 * f);
        vec4 local = vec4(p, 1.0);
        #ifdef USE_INSTANCING
          local = instanceMatrix * local;
        #endif
        gl_Position = projectionMatrix * modelViewMatrix * local;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vColor;
      void main() {
        gl_FragColor = vec4(vColor, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ---------------------------------------------------------------- straw men

/**
 * A decoy scarecrow on a post: a sacking smock, stuffed sleeves along a crossbar (one may have
 * come loose and droop), straw at the cuffs and the hem, and a faceless head of bound straw.
 * Hats by `variant`: none (a straw topknot), an upturned tin pail, or a rag tied round. Never a
 * flat brim like his, never a face, never a light.
 */
function decoy(c, rand, x, z, variant) {
  const y = heightAt(x, z);
  const m = place(x, y, z, rand.range(-0.2, 0.2), 0, rand.range(-0.06, 0.06));
  const w = (lx, ly, lz) => new THREE.Vector3(lx, ly, lz).applyMatrix4(m);
  const bar = rand.range(1.38, 1.47), smock = K.smock[variant % 3];
  const tint = footTint(y, y + 0.8, C.woodDark, 0.7);
  c.lit.add(post(bar + 0.62, 0.055, 0.04, { radial: 5, rows: 2 }), at(m, 0, -0.35, 0), C.wood, { tint });
  c.lit.add(post(1.3, 0.034, 0.028, { radial: 5, rows: 1 }), at(m, -0.65, bar, 0.05, 0, 0, -Math.PI / 2 + rand.range(-0.05, 0.05)), C.wood);
  c.lit.add(new THREE.TorusGeometry(0.06, 0.014, 4, 7), at(m, 0, bar, 0.08, 0, 0, 0.7, [1, 1.3, 1]), C.rope);

  // The smock: flared, flattened front to back, its hem torn.
  const body = new THREE.CylinderGeometry(0.15, 0.25, 0.74, 9, 3, true);
  warp(body, (v) => {
    v.z *= 0.72;
    if (v.y < -0.36) v.y += 0.07 * Math.abs(Math.sin(Math.atan2(v.z, v.x) * 3.5 + variant));
  });
  c.lit.add(roughen(body, 0.018, 7 + variant), at(m, 0, bar - 0.34, 0.03), smock, { tint: (v, col) => col.multiplyScalar(0.8 + 0.2 * smooth((v.y - y - 0.7) / 0.6)) });
  c.lit.add(new THREE.TorusGeometry(0.2, 0.016, 4, 10), at(m, 0, bar - 0.43, 0.03, 0, Math.PI / 2, 0, [1, 0.72, 1]), C.rope);
  // A patch, sewn on crooked.
  const pc = w(rand.range(-0.08, 0.06), bar - rand.range(0.2, 0.32), 0.23);
  const ps = 0.06;
  c.strands.quad([pc.x - ps, pc.y - ps, pc.z, 0], [pc.x + ps, pc.y - ps * 0.8, pc.z, 0], [pc.x + ps * 0.9, pc.y + ps, pc.z, 0], [pc.x - ps * 1.1, pc.y + ps * 0.9, pc.z, 0], shade(K.smock[(variant + 1) % 3], 0.8), K.smock[(variant + 1) % 3]);
  // Sleeves stuffed along the bar; on `droop` one has come loose and hangs.
  const droop = variant === 1 ? 1 : variant === 2 ? -1 : 0;
  for (const s of [-1, 1]) {
    const loose = s === droop;
    const pts = loose
      ? [[s * 0.1, bar - 0.02, 0.04], [s * 0.3, bar - 0.05, 0.05], [s * 0.4, bar - 0.25, 0.07], [s * 0.43, bar - 0.47, 0.08]]
      : [[s * 0.1, bar - 0.02, 0.04], [s * 0.32, bar + 0.01, 0.05], [s * 0.6, bar - 0.01, 0.05]];
    c.lit.add(tube(pts.map((p) => w(...p)), [0.08, 0.072, 0.064], 6, loose ? 6 : 4), null, smock);
    const cuff = w(...pts[pts.length - 1]);
    for (let i = 0; i < 7; i++) {
      const out = loose ? [rand.range(-0.05, 0.05), -rand.range(0.07, 0.14)] : [s * rand.range(0.06, 0.15), rand.range(-0.1, 0.06)];
      c.strands.blade(cuff.x, cuff.y + rand.range(-0.03, 0.03), cuff.z + 0.02, out[0], out[1], 0, 0.02, C.stubble, C.straw, 0.01);
    }
  }
  for (let i = 0; i < 12; i++) {
    const a = rand.range(-1.2, 1.2), p = w(Math.sin(a) * 0.2, bar - 0.66, Math.cos(a) * 0.15 + 0.03);
    c.strands.blade(p.x, p.y, p.z, rand.range(-0.05, 0.05), -rand.range(0.06, 0.16), 0, 0.022, C.stubble, C.straw, 0.012);
  }

  // The head: a bundle of straw bound at the neck, no face.
  const head = bar + 0.25;
  c.lit.add(roughen(new THREE.SphereGeometry(1, 9, 6), 0.1, 11 + variant), at(m, 0, head, 0.03, 0, 0, 0, [0.12, 0.155, 0.11]), K.strawHead, { tint: (v, col) => col.multiplyScalar(0.75 + 0.3 * smooth((v.y - y - head + 0.1) / 0.25)) });
  c.lit.add(new THREE.TorusGeometry(0.065, 0.015, 4, 8), at(m, 0, head - 0.12, 0.03, 0, Math.PI / 2, 0), C.rope);
  for (let i = 0; i < 9; i++) {
    const p = w(rand.range(-0.07, 0.07), head - 0.15, 0.09);
    c.strands.blade(p.x, p.y, p.z, rand.range(-0.06, 0.06), -rand.range(0.05, 0.1), 0, 0.02, C.stubble, C.straw, 0.008);
  }
  if (variant === 0) {
    // A topknot of straw where a hat would be.
    for (let i = 0; i < 10; i++) {
      const p = w(rand.range(-0.03, 0.03), head + 0.13, 0.03);
      c.strands.blade(p.x, p.y, p.z, rand.range(-0.1, 0.1), rand.range(0.07, 0.15), 0, 0.022, C.stubble, C.straw, 0.02);
    }
  } else if (variant === 1) {
    // An old pail turned upside down for a hat, its handle hanging.
    c.lit.add(new THREE.CylinderGeometry(0.075, 0.118, 0.11, 9, 1), at(m, 0.03, head + 0.155, 0.03, 0, 0.1, -0.5), K.tin, { tint: (v, col) => col.multiplyScalar(0.8 + 0.25 * Math.abs(Math.sin(v.x * 60))) });
    c.lit.add(new THREE.TorusGeometry(0.115, 0.007, 3, 9, Math.PI), at(m, 0.01, head + 0.11, 0.035, 0, 0.15, Math.PI + 0.2), K.tin);
    crow(c, ...w(-0.5, bar + 0.03, 0.06).toArray(), 0.2, 0.85); // a crow on the arm: it is not fooled either
  } else {
    // A rag tied over the crown, knotted at the side, its ends hanging.
    c.lit.add(roughen(new THREE.SphereGeometry(1, 9, 4, 0, TAU, 0, Math.PI / 2), 0.08, 5), at(m, 0, head + 0.025, 0.03, 0, 0, 0.12, [0.135, 0.15, 0.125]), K.rag);
    const knot = w(0.12, head - 0.02, 0.06);
    c.lit.add(new THREE.SphereGeometry(0.025, 5, 4), place(knot.x, knot.y, knot.z), K.rag);
    c.strands.quad([knot.x, knot.y - 0.16, knot.z, 0.02], [knot.x + 0.05, knot.y - 0.15, knot.z, 0.02], [knot.x + 0.03, knot.y, knot.z, 0], [knot.x - 0.01, knot.y, knot.z, 0], shade(K.rag, 0.8), K.rag);
  }
  c.clear.push({ x, z, r: 0.6 });
}

// ---------------------------------------------------------------- hedges, hurdles, the stile

/** A hedge of rough leafy masses from x0 to x1 along z, `h` tall, with twigs poking out of the top. */
/**
 * A thorn hedge from x0 to x1 along z, about `h` tall and `depth` thick: one continuous mass
 * with a lumpy top and face, speckled like small leaves and darker at the foot, its ends rounded
 * off, and bare twigs poking out of the top and the face.
 */
function hedge(c, rand, x0, x1, z, h, { depth = 0.5, colour = K.hedge, twigs = 14 } = {}) {
  const len = x1 - x0, scale = Math.max(0.3, h * 0.42);
  const segs = Math.max(8, Math.round(len / Math.min(0.16, scale * 0.4))), radial = 12;
  const waves = [0, 1, 2].map((i) => [rand.range(0, TAU), ((i + 1) * rand.range(0.85, 1.2)) / scale, 0.55 / (i + 1)]);
  const profile = (px) => waves.reduce((a, [ph, f, amp]) => a + amp * Math.sin(px * f + ph), 0) / 0.95;
  const phase = rand.range(0, 10);
  const g = new THREE.CylinderGeometry(1, 1, len, radial, segs, false);
  warp(g, (v) => {
    const u = v.y / len + 0.5, px = x0 + u * len;
    const sn = v.x, cs = v.z; // round the section: sn up, cs towards the camera
    const end = Math.sqrt(smooth((Math.min(u, 1 - u) * len) / Math.min(0.5, len / 3)));
    const top = h * (0.84 + 0.16 * profile(px));
    const lump = 1 + 0.14 * Math.sin(px * (5.1 / scale) + sn * 2.3 + phase) * Math.sin(px * (3.3 / scale) - cs * 2.9 + sn * 1.7);
    const ry = ((top + 0.12) / 2) * lump * end, rz = (depth / 2) * lump * end;
    v.set(px, heightAt(px, z) + top / 2 - 0.06 + ry * sn, z + rz * cs);
  });
  const speckle = (v) => 0.7 + 0.45 * (0.5 + 0.5 * Math.sin(v.x * 41.3 + v.y * 57.1 + v.z * 23.9) * Math.sin(v.x * 13.7 - v.y * 29.3 + v.z * 47.1));
  c.lit.add(g, null, colour, {
    tint: (v, col) => col.multiplyScalar(speckle(v) * lerp(0.62, 1.1, smooth((v.y - heightAt(v.x, v.z)) / (h * 0.75)))),
    sway: (v) => (0.012 * Math.max(0, v.y)) / h,
  });
  for (let x = x0 + 0.2; x < x1; x += 0.4) c.clear.push({ x, z, r: Math.max(0.3, depth * 0.6) });
  const n = Math.round(len * twigs);
  for (let i = 0; i < n; i++) {
    const px = rand.range(x0 + 0.1, x1 - 0.1), pz = z + depth * rand.range(0.05, 0.3);
    const top = h * (0.84 + 0.16 * profile(px));
    const up = rand() < 0.7, by = up ? top * rand.range(0.75, 0.92) : top * rand.range(0.35, 0.7);
    const tx = rand.range(-0.3, 0.3) * h, ty = (up ? rand.range(0.18, 0.34) : rand.range(0.02, 0.12)) * h;
    c.strands.stalk(px, by, pz, tx * 0.4, ty * 0.55, tx, ty, 0.016 + 0.006 * h, K.twig, shade(K.twig, 0.8), 0.02);
  }
}

/**
 * A wattle hurdle standing on its stakes, from (x0, z0) to (x1, z1): withies woven between
 * upright sails (banded light and dark), the sails' tops poking out above.
 */
function hurdle(c, rand, x0, z0, x1, z1, h) {
  const len = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(-(z1 - z0), x1 - x0);
  const mx = (x0 + x1) / 2, mz = (z0 + z1) / 2, y = Math.min(heightAt(x0, z0), heightAt(x1, z1));
  const rows = Math.max(2, Math.round(h / 0.13));
  const g = new THREE.BoxGeometry(len, h, 0.05, 1, rows, 1).translate(0, h / 2, 0);
  const bow = rand.range(-0.03, 0.03);
  warp(g, (v) => {
    v.z += bow * Math.sin(Math.PI * (v.x / len + 0.5)) + 0.012 * Math.sin(v.y * 40 + v.x * 3);
  });
  const lean = rand.range(-0.06, 0.06);
  const m = place(mx, y + 0.03, mz, yaw, lean, rand.range(-0.02, 0.02));
  c.lit.add(roughen(g, 0.012, rand.int(1, 99)), m, C.woodPale, {
    tint: (v, col) => {
      const band = Math.abs(Math.sin(((v.y - y) / h) * rows * Math.PI));
      col.copy(K.wattle).lerp(C.woodDark, 0.05 + 0.3 * band).multiplyScalar(0.95 + 0.25 * smooth((v.y - y) / h));
    },
  });
  const sails = Math.max(2, Math.round(len / 0.3));
  for (let i = 0; i <= sails; i++) {
    const lx = -len / 2 + (i / sails) * len, top = h + rand.range(0.03, 0.1);
    c.lit.add(new THREE.BoxGeometry(0.026, top + 0.12, 0.026), at(m, lx, (top - 0.12) / 2, 0, 0, 0, rand.range(-0.04, 0.04)), C.wood);
  }
}

/** A run of hurdles along a line, each on its own crook, with a stake at every joint. */
function hurdles(c, rand, x0, z0, x1, z1, h, { gap = -1 } = {}) {
  const len = Math.hypot(x1 - x0, z1 - z0), n = Math.max(1, Math.round(len / 1.8));
  for (let i = 0; i < n; i++) {
    const a = i / n, b = (i + 1) / n;
    if (i !== gap) hurdle(c, rand, lerp(x0, x1, a) + 0.03, lerp(z0, z1, a), lerp(x0, x1, b) - 0.03, lerp(z0, z1, b), h * rand.range(0.92, 1.05));
    const sx = lerp(x0, x1, a), sz = lerp(z0, z1, a);
    c.lit.add(plank(0.07, h + 0.35, 0.07, { lean: rand.range(-0.05, 0.05), rough: 0.006, seed: i, taper: 0.2 }), place(sx, heightAt(sx, sz) - 0.2, sz), C.woodDark);
  }
}

/**
 * A post-and-rail fence from (x0, z0) to (x1, z1): leaning posts and `rails` rails up to `h`,
 * the odd one sagging or gone. Open, so the field still shows through behind the lane.
 */
function railFence(c, rand, x0, z0, x1, z1, h, rails = 3) {
  const len = Math.hypot(x1 - x0, z1 - z0), yaw = Math.atan2(-(z1 - z0), x1 - x0);
  const n = Math.max(1, Math.round(len / 1.7)), fx = Math.sin(yaw), fz = Math.cos(yaw);
  for (let i = 0; i <= n; i++) {
    const t = i / n, px = lerp(x0, x1, t), pz = lerp(z0, z1, t), y = heightAt(px, pz);
    c.lit.add(plank(0.1, h + 0.32, 0.1, { lean: rand.range(-0.06, 0.06), leanZ: rand.range(-0.04, 0.04), rough: 0.008, seed: i + 1, taper: 0.15 }), place(px, y - 0.2, pz, yaw), C.woodDark, { tint: footTint(y, y + 0.5, C.earth, 0.6) });
    if (i === n) break;
    const qx = lerp(x0, x1, (i + 1) / n), qz = lerp(z0, z1, (i + 1) / n), y1 = heightAt(qx, qz);
    const span = len / n, mx = (px + qx) / 2, mz = (pz + qz) / 2, my = (y + y1) / 2;
    for (let r = 0; r < rails; r++) {
      if (rand() < 0.1) continue;
      const ry = (h * (r + 1)) / rails - 0.05, sag = rand() < 0.15 ? rand.range(0.1, 0.25) : rand.range(-0.03, 0.03);
      c.lit.add(new THREE.BoxGeometry(span + 0.06, 0.075, 0.035), place(mx + fx * 0.06, my + ry - Math.abs(sag) * 0.5, mz + fz * 0.06, yaw, 0, Math.atan2(y1 - y, span) + sag / span), C.woodPale, { tint: (v, col) => col.multiplyScalar(rand.range(0.8, 1.05)) });
    }
  }
}

/**
 * The pen's front: stakes knocked in along z with a low rail between them, some of it gone;
 * kept under the camera's line to the cast's feet.
 */
function lowRail(c, rand, x0, x1, z, h) {
  const n = Math.max(1, Math.round((x1 - x0) / 1.25));
  for (let i = 0; i <= n; i++) {
    const x = lerp(x0, x1, i / n) + rand.range(-0.1, 0.1), y = heightAt(x, z);
    if (i > 0 && i < n && rand() < 0.2) continue;
    c.lit.add(plank(0.06, h + 0.24, 0.06, { lean: rand.range(-0.08, 0.08), rough: 0.006, seed: i + 3, taper: 0.25 }), place(x, y - 0.2, z), C.woodDark);
    if (i === n || rand() < 0.25) continue;
    const span = (x1 - x0) / n;
    c.lit.add(new THREE.BoxGeometry(span, 0.05, 0.035), place(x + span / 2, y + h - 0.06 + rand.range(-0.03, 0.03), z + 0.04, 0, 0, rand.range(-0.04, 0.04)), C.wood);
  }
}

/**
 * The stile into the pen: a post-and-rail fence across the lane at x, skewed like the gate,
 * with a step plank either side where the lane crosses and a taller hand post.
 */
function stile(c, rand, x, height, skew) {
  const m = place(x, 0, 0, skew);
  const zs = [-1.6, -0.55, 0.55, 1.6];
  for (const lz of zs) {
    const tall = lz === -0.55 ? 1.25 : height + 0.15;
    c.lit.add(plank(0.11, tall + 0.3, 0.11, { lean: rand.range(-0.04, 0.04), rough: 0.008, seed: Math.round(lz * 10) + 20, taper: 0.12 }), at(m, 0, -0.3, lz), C.woodDark, { tint: footTint(0, 0.5, C.earth, 0.6) });
  }
  for (const ry of [0.38, height - 0.06]) {
    for (let i = 0; i < zs.length - 1; i++) {
      const a = zs[i], b = zs[i + 1];
      c.lit.add(new THREE.BoxGeometry(0.04, 0.085, b - a + 0.1), at(m, 0.07, ry + rand.range(-0.02, 0.02), (a + b) / 2, 0, rand.range(-0.03, 0.03), 0), C.woodPale, { tint: (v, col) => col.multiplyScalar(rand.range(0.75, 0.95)) });
    }
  }
  for (const s of [-1, 1]) {
    c.lit.add(plank(0.26, 0.05, 0.95, { rough: 0.006, seed: s + 5 }), at(m, s * 0.33, 0.3, 0, 0, 0, s * 0.04), C.wood);
    for (const lz of [-0.36, 0.36]) c.lit.add(new THREE.BoxGeometry(0.06, 0.34, 0.06), at(m, s * 0.33, 0.13, lz), C.woodDark);
  }
  c.clear.push({ x, z: -1.6, r: 0.3 }, { x, z: 1.6, r: 0.3 });
}

// ---------------------------------------------------------------- the gate

/**
 * The gate's fixed parts (two heavy posts with hinge straps and the bar's cradles, merged into
 * the lit batch) and its two moving parts, built in their own frames: the leaf (hinge at the
 * origin, reaching along +z) and the drop-bar (its pin at the origin, along +z).
 */
function gateParts(c, rand, x) {
  const m = place(x, 0, 0, GATE.skew), H = GATE.height, half = GATE.half;
  for (const lz of [-half, half]) {
    c.lit.add(plank(0.2, H + 0.65, 0.2, { rough: 0.012, seed: lz > 0 ? 7 : 8, taper: 0.1, lean: rand.range(-0.02, 0.02) }), at(m, 0, -0.32, lz), C.woodDark, { tint: footTint(0, 0.6, C.earth, 0.7) });
    c.lit.add(new THREE.ConeGeometry(0.16, 0.14, 4), at(m, 0, H + 0.38, lz, Math.PI / 4), C.woodDark);
    for (let i = 0; i < 2; i++) stone(c, rand, x + Math.sin(GATE.skew) * lz + rand.range(-0.25, 0.25), Math.cos(GATE.skew) * lz + Math.sign(lz) * rand.range(0.05, 0.25), rand.range(0.07, 0.1));
  }
  for (const ry of [0.32, 1.12]) c.lit.add(new THREE.BoxGeometry(0.07, 0.05, 0.06), at(m, 0, ry, -half + 0.11), C.iron); // the hinge pins
  c.lit.add(new THREE.BoxGeometry(0.06, 0.2, 0.1), at(m, -0.12, GATE.barY, half), C.iron); // the bar's pin plate
  // The leaf hangs between the posts and turns about the hinge post's face; the bar's pin is on
  // the same post, on his side.
  const posts = [new THREE.Vector3(0, 0, -half).applyMatrix4(m), new THREE.Vector3(0, 0, half).applyMatrix4(m)];
  const hinge = new THREE.Vector3(0, 0, -half + 0.1).applyMatrix4(m);
  const pin = new THREE.Vector3(-0.15, GATE.barY, half).applyMatrix4(m);
  for (const p of posts) c.clear.push({ x: p.x, z: p.z, r: 0.35 });
  // Where the leaf swings open: no stubble through it.
  for (let d = 0.5; d < 3.3; d += 0.6) c.clear.push({ x: hinge.x + d * 0.98, z: hinge.z - d * 0.2, r: 0.45 });

  // The leaf: five rails, two stiles, a middle upright and a brace from the low hinge corner to
  // the high latch corner, the far end sagging a little.
  const leaf = new Batch({ chunked: false });
  const W = 2 * half - 0.24, sag = 0.05; // from the hinge post's face to just short of the latch post's
  const rail = (ry, thick) => leaf.add(new THREE.BoxGeometry(0.04, thick, W - 0.04), place(0, ry - sag / 2, 0.02 + W / 2, 0, sag / W, 0), C.woodPale, { tint: (v, col) => col.multiplyScalar(0.78 + 0.05 * Math.sin(ry * 9)) });
  for (const ry of [0.24, 0.5, 0.76, 1.02]) rail(ry, 0.085);
  rail(H - 0.07, 0.12);
  leaf.add(new THREE.BoxGeometry(0.06, H - 0.04, 0.1), place(0, 0.04 + (H - 0.04) / 2, 0.06), C.wood);
  leaf.add(new THREE.BoxGeometry(0.06, H - 0.1, 0.09), place(0, 0.07 + (H - 0.1) / 2 - sag, W - 0.04), C.wood);
  leaf.add(new THREE.BoxGeometry(0.05, H - 0.2, 0.08), place(0.01, 0.1 + (H - 0.2) / 2 - sag / 2, 0.02 + W / 2), C.wood);
  const brace = Math.hypot(W - 0.2, H - 0.3);
  leaf.add(new THREE.BoxGeometry(0.035, brace, 0.085), place(0.04, 0.15 + (H - 0.3) / 2 - sag / 2, 0.02 + W / 2, 0, Math.atan2(W - 0.2, H - 0.3), 0), C.wood);
  for (const ry of [0.32, 1.12]) leaf.add(new THREE.BoxGeometry(0.05, 0.035, 0.45), place(0.035, ry, 0.24), C.iron);
  // The keeper the bar drops into, on his side of the leaf.
  const keep = 2 * half - 0.1 - GATE.bar + 0.08;
  leaf.add(new THREE.BoxGeometry(0.16, 0.025, 0.05), place(-0.09, GATE.barY - 0.06, keep), C.iron);
  leaf.add(new THREE.BoxGeometry(0.025, 0.13, 0.05), place(-0.18, GATE.barY - 0.01, keep), C.iron);

  // The drop-bar: a squared oak beam with iron bands, pinned on the latch post and reaching
  // back along -z over the lane to the keeper.
  const bar = new Batch({ chunked: false });
  bar.add(plank(0.085, GATE.bar + 0.1, 0.095, { rough: 0.006, seed: 9 }), place(0, 0, 0.1, 0, -Math.PI / 2, 0), K.oak);
  for (const lz of [-0.08, -GATE.bar * 0.55, -GATE.bar + 0.12]) bar.add(new THREE.BoxGeometry(0.1, 0.11, 0.05), place(0, 0, lz), C.iron);
  bar.add(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 5), place(0, 0, 0, 0, 0, Math.PI / 2), C.iron); // the pin
  // At the lane's middle (z = 0) the bar is here before it is lifted: where his hands go.
  const latch = new THREE.Vector3(-0.14, GATE.barY, 0).applyMatrix4(m);
  return { leaf, bar, hinge, pin, latch, posts };
}

// ---------------------------------------------------------------- the lych-gate and the shoe

/**
 * The roofed gate into the churchyard just past the lane's end: four oak posts on stone pads,
 * tie beams and braces, a steep shingled roof, the gate shut. On the back post nearest the
 * lane, a little barred box holds an iron shoe (a cold-iron cap for a staff's foot: the irons,
 * a teaser; not to be had in this level). Returns where the shoe is.
 */
function lychGate(c, rand, x0, x1) {
  const half = 1.55, posts = [[x0, -half], [x1, -half], [x0, half], [x1, half]];
  for (const [px, pz] of posts) {
    const y = heightAt(px, pz);
    c.lit.add(plank(0.36, 0.3, 0.36, { rough: 0.02, seed: 4, taper: 0.1 }), place(px, y - 0.1, pz), C.stone, { tint: footTint(y, y + 0.25, C.moss, 0.55) });
    c.lit.add(plank(0.2, 2.2, 0.2, { rough: 0.01, seed: 2, taper: 0.06 }), place(px, y + 0.18, pz, rand.range(-0.05, 0.05)), K.oak, { tint: footTint(y, y + 0.7, C.woodDark, 0.6) });
    c.clear.push({ x: px, z: pz, r: 0.4 });
  }
  const top = 2.4, ridge = 3.4, eave = 2.32, over = 0.38, reach = 1.98, span = x1 - x0;
  for (const pz of [-half, half]) {
    c.lit.add(new THREE.BoxGeometry(span + 0.5, 0.17, 0.22), place((x0 + x1) / 2, top, pz), K.oak);
    for (const [px, s] of [[x0, 1], [x1, -1]]) c.lit.add(new THREE.BoxGeometry(0.08, 0.55, 0.1), place(px + s * 0.22, top - 0.3, pz, 0, 0, s * 0.8), K.oak);
  }
  for (const px of [x0, x1]) {
    c.lit.add(new THREE.BoxGeometry(0.22, 0.17, 2 * half + 0.5), place(px, top + 0.16, 0), K.oak);
    c.lit.add(new THREE.BoxGeometry(0.12, ridge - top - 0.2, 0.12), place(px, (top + ridge) / 2, 0), K.oak); // the king post
  }
  // The roof: two pitched slopes of shingles in rows, a ridge beam, bargeboards at the gables.
  const slopeLen = Math.hypot(reach, ridge - eave), pitch = Math.atan2(ridge - eave, reach);
  for (const s of [-1, 1]) {
    const g = new THREE.BoxGeometry(span + 2 * over, 0.07, slopeLen, 1, 1, 9);
    const roof = place((x0 + x1) / 2, (ridge + eave) / 2, (s * reach) / 2, 0, s * pitch, 0);
    c.lit.add(roughen(g, 0.012, 3 + s), roof, K.roof, {
      tint: (v, col) => {
        const row = Math.abs(Math.sin(Math.abs(v.z) * 14));
        col.copy(K.roof).lerp(C.stone, 0.12 + 0.18 * row).multiplyScalar(0.85 + 0.2 * Math.sin(v.x * 7 + v.z * 3) ** 2);
      },
    });
    for (const gx of [x0 - over, x1 + over]) {
      c.lit.add(new THREE.BoxGeometry(0.05, 0.2, slopeLen + 0.1), place(gx, (ridge + eave) / 2 - 0.08, (s * reach) / 2, 0, s * pitch, 0), C.woodDark);
    }
  }
  c.lit.add(new THREE.BoxGeometry(span + 2 * over + 0.1, 0.12, 0.14), place((x0 + x1) / 2, ridge + 0.04, 0), C.woodDark);
  for (const gx of [x0 - over - 0.02, x1 + over + 0.02]) c.lit.add(new THREE.ConeGeometry(0.06, 0.34, 4), place(gx, ridge + 0.2, 0, Math.PI / 4), C.woodDark);
  // The gate, shut across the way in: two oak leaves of boards and a ledge.
  for (const s of [-1, 1]) {
    const m = place(x0 + 0.02, 0, s * 0.72, 0, 0, 0);
    c.lit.add(new THREE.BoxGeometry(0.05, 1.0, 1.36), at(m, 0, 0.62, 0), K.oak, { tint: (v, col) => col.multiplyScalar(0.8 + 0.2 * Math.abs(Math.sin(v.z * 22))) });
    c.lit.add(new THREE.BoxGeometry(0.06, 0.1, 1.36), at(m, -0.03, 0.95, 0), C.woodDark);
    c.lit.add(new THREE.BoxGeometry(0.06, 0.1, 1.36), at(m, -0.03, 0.3, 0), C.woodDark);
  }
  // The shoe, behind bars in a box on the back post's face towards the lane.
  const bx = x0, by = 1.36, bz = -half + 0.19;
  const box = place(bx, by, bz);
  c.lit.add(new THREE.BoxGeometry(0.24, 0.3, 0.02), at(box, 0, 0, -0.08), C.woodPale); // a pale back: the iron shows against it
  for (const s of [-1, 1]) c.lit.add(new THREE.BoxGeometry(0.025, 0.32, 0.17), at(box, s * 0.125, 0, 0), K.oak);
  c.lit.add(new THREE.BoxGeometry(0.27, 0.025, 0.17), at(box, 0, -0.16, 0), K.oak);
  c.lit.add(new THREE.ConeGeometry(0.21, 0.1, 4, 1), at(box, 0, 0.2, 0, Math.PI / 4, 0, 0, [1, 1, 0.75]), K.roof);
  for (let i = 0; i < 5; i++) c.lit.add(new THREE.BoxGeometry(0.012, 0.3, 0.012), at(box, -0.09 + i * 0.045, 0, 0.075), C.iron);
  c.lit.add(new THREE.BoxGeometry(0.25, 0.014, 0.014), at(box, 0, 0.05, 0.076), C.iron);
  const shoe = at(box, 0.0, -0.02, -0.01, 0.3, 0, 0.12);
  c.lit.add(new THREE.CylinderGeometry(0.031, 0.027, 0.12, 9, 1), shoe.clone(), K.shoe);
  c.lit.add(new THREE.CylinderGeometry(0.02, 0.031, 0.025, 9, 1), at(shoe, 0, -0.072, 0), K.shoe);
  for (let i = 0; i < 9; i++) {
    const a = (i / 9) * TAU;
    c.lit.add(new THREE.BoxGeometry(0.009, 0.009, 0.009), at(shoe, Math.cos(a) * 0.026, -0.085, Math.sin(a) * 0.026), mix(K.shoe, C.stone, 0.35));
  }
  c.lit.add(new THREE.TorusGeometry(0.016, 0.004, 3, 6), at(shoe, 0, 0.068, 0), C.iron);
  return new THREE.Vector3(bx, by - 0.02, bz - 0.01);
}

// ---------------------------------------------------------------- odds and ends

/** A board on a post with a scarecrow painted on it in pale strokes (no face, no hat). */
function paintedSign(c, rand, x, z) {
  const y = heightAt(x, z);
  c.lit.add(plank(0.075, 1.55, 0.075, { lean: 0.03, rough: 0.006, seed: 12, taper: 0.1 }), place(x, y - 0.3, z), C.woodDark, { tint: footTint(y, y + 0.5, C.earth, 0.6) });
  const m = place(x + 0.02, y + 0.94, z + 0.06, 0.1, 0, -0.06);
  c.lit.add(plank(0.64, 0.48, 0.03, { rough: 0.008, seed: 4 }), m.clone(), C.wood);
  const stroke = (w, h, lx, ly, roll = 0) => c.lit.add(new THREE.BoxGeometry(w, h, 0.006), at(m, lx, ly, 0.018, 0, 0, roll), K.paint);
  stroke(0.026, 0.36, 0, 0.21);
  stroke(0.34, 0.026, 0, 0.31, 0.04);
  c.lit.add(new THREE.CylinderGeometry(0.045, 0.045, 0.006, 9), at(m, 0, 0.39, 0.018, 0, Math.PI / 2, 0), K.paint);
  c.lit.add(slab([[-0.09, 0], [0.09, 0], [0.05, 0.2], [-0.05, 0.2]], 0.006), at(m, 0, 0.09, 0.018), K.paint);
  // and three birds flying off, as dark ticks
  for (const [lx, ly] of [[0.2, 0.4], [0.24, 0.33], [-0.21, 0.37]]) c.lit.add(new THREE.BoxGeometry(0.045, 0.012, 0.006), at(m, lx, ly, 0.018, 0, 0, 0.35), C.crow);
  c.clear.push({ x, z, r: 0.3 });
}

/** The sleeper's bed: a low heap of trodden straw, long enough to lie on. */
function strawBed(c, rand, x, z) {
  c.lit.add(roughen(new THREE.SphereGeometry(1, 10, 5), 0.1, 17), place(x, -0.02, z, 0.05, 0, 0, [1.05, 0.12, 0.42]), shade(C.straw, 0.7), { tint: footTint(-0.02, 0.08, C.earth, 0.6) });
  for (let i = 0; i < 70; i++) {
    const a = rand.range(0, TAU), r = Math.sqrt(rand()) * 1.0;
    const px = x + Math.cos(a) * r * 1.15, pz = z + Math.sin(a) * r * 0.5;
    c.strands.blade(px, 0.005 + 0.08 * (1 - r), pz, rand.range(-0.18, 0.18), rand.range(0.01, 0.05), rand.range(-0.05, 0.05), 0.022, C.stubble, C.straw, 0.003);
  }
}

/** Loose straw trodden flat across a stretch of the lane (the threshing floor). */
function floorStraw(c, rand, x0, x1, n) {
  for (let i = 0; i < n; i++) {
    const px = rand.range(x0, x1), pz = rand.range(-2.1, 1.4);
    const a = rand.range(0, Math.PI), len = rand.range(0.08, 0.2);
    c.strands.blade(px, 0.004, pz, Math.cos(a) * len, 0.008, Math.sin(a) * len * 0.5, 0.02, shade(C.straw, rand.range(0.55, 0.8)), shade(C.stubble, 0.8), 0);
  }
}

/** A threshing flail leaning on something: a long handle and a short swingle on a leather hinge. */
function flail(c, x, z, lean) {
  const y = heightAt(x, z);
  c.lit.add(tube([[x, y, z], [x + lean * 1.3, y + 1.3, z - 0.05]], 0.02, 5, 1), null, C.woodPale);
  c.lit.add(tube([[x + lean * 1.3, y + 1.3, z - 0.05], [x + lean * 1.3 + 0.04, y + 0.75, z - 0.02]], 0.024, 5, 1), null, C.wood);
  c.lit.add(new THREE.TorusGeometry(0.025, 0.008, 3, 6), place(x + lean * 1.3, y + 1.3, z - 0.05), C.rope);
}

/** A dark yew: a short thick trunk under heaped rounded masses. */
function yew(c, rand, x, z, h) {
  const y = heightAt(x, z);
  c.lit.add(tube([[x, y - 0.3, z], [x + 0.1, y + h * 0.3, z], [x - 0.05, y + h * 0.55, z]], [0.3, 0.22, 0.12], 6, 3), null, C.bark);
  for (let i = 0; i < 7; i++) {
    const a = rand.range(0, TAU), r = rand.range(0.2, 0.9), up = rand.range(0.35, 0.95);
    c.lit.add(roughen(new THREE.SphereGeometry(1, 9, 6), 0.14, rand.int(1, 99)), place(x + Math.cos(a) * r, y + h * up, z + Math.sin(a) * r * 0.6, rand.range(0, TAU), 0, 0, [rand.range(0.8, 1.2) * (1.1 - up * 0.5), rand.range(0.6, 0.9), 0.8]), shade(K.yew, rand.range(0.8, 1.05)));
  }
  c.clear.push({ x, z, r: 1.4 });
}

// ---------------------------------------------------------------- the whole field

/**
 * Builds the level's field into the collectors `c` (see props.js) from `level` (LEVEL1's
 * shape), and returns the parts that move and where things are.
 * @param {object} c the stage's collectors
 * @param {object} level the level (play/level.js)
 * @param {{ low?: boolean }} [options] low: fewer background props (the gameplay ones are the same)
 */
export function buildFallow(c, level, { low = false } = {}) {
  const rand = rng(2203);
  const L = level.lane;

  // --- the lamps
  const lamps = level.lamps.map((lamp, i) => ({ lamp, ...lampStandard(c, rng(410 + i), lamp) }));

  // --- the posts: his own (crows and all, the straw he left), and the empty ones
  const posts = level.posts.map((p, i) => {
    const own = p.kind === "own";
    const r = scarecrowPole(c, rng(own ? 1031 : 520 + i), p.x, p.z, { crows: own, heap: own, hook: POST_HOOK });
    return { x: p.x, z: p.z, kind: p.kind, hook: new THREE.Vector3(...r.hook), radius: r.radius };
  });

  // --- the decoys: one pattern, three seeded variations
  const decoys = level.decoys.map((d, i) => {
    decoy(c, rng(610 + i * 7), d.x, d.z, i % 3);
    return { x: d.x, z: d.z };
  });

  // --- cover: a low hedge in front of the lane
  for (const cov of level.cover || []) {
    if (cov.kind === "hedge") hedge(c, rng(711), cov.from, cov.to, cov.z, 0.74, { depth: 0.5, twigs: 44 });
  }

  // --- barriers across the lane
  let gate = null;
  for (const b of level.barriers || []) {
    if (b.kind === "fence") {
      fence(c, rng(801), b.x - 0.3, -1.66, b.x + 0.3, 1.66, { height: b.height, gone: 0.12, color: C.woodPale });
      fence(c, rng(802), b.x - 0.6, -4.8, b.x - 0.32, -1.85, { height: b.height + 0.1, gone: 0.3, color: C.woodPale });
      fence(c, rng(803), b.x + 0.32, 1.85, b.x + 0.5, 3.4, { height: 0.32, gone: 0.45, color: C.woodDark });
    } else if (b.kind === "stile") {
      stile(c, rng(811), b.x, b.height, GATE.skew * 0.7);
    } else if (b.kind === "gate") {
      gate = { barrier: b, ...gateParts(c, rng(821), b.x) };
    }
  }

  // --- the pen: from the stile to the gate, hurdles behind, low hurdles in front, straw on the floor
  const stileX = (level.barriers.find((b) => b.kind === "stile") || { x: 4 }).x;
  const gateX = gate ? gate.barrier.x : 15;
  const penRand = rng(901);
  const backZ = -2.25, frontZ = 2.45;
  const sk = Math.tan(GATE.skew * 0.7) * 1.6;
  railFence(c, penRand, stileX - sk, backZ, gateX - 0.6, backZ, 1.0);
  railFence(c, penRand, stileX - sk + 0.02, -1.7, stileX - sk, backZ, 1.0, 2);
  railFence(c, penRand, gateX - 0.6, backZ, gate ? gate.posts[0].x - 0.05 : gateX - 0.6, -1.7, 1.0, 2);
  // Spare hurdles stood against the back rails, and one fallen.
  hurdle(c, penRand, 6.6, backZ - 0.12, 8.3, backZ - 0.16, 0.95);
  hurdle(c, penRand, 8.4, backZ - 0.14, 10.0, backZ - 0.12, 0.9);
  hurdle(c, penRand, 12.0, backZ - 0.12, 13.6, backZ - 0.2, 0.95);
  lowRail(c, penRand, stileX + sk + 0.2, gateX + 0.5, frontZ, 0.26);
  for (let x = stileX + 0.4; x < gateX - 0.7; x += 0.7) c.clear.push({ x, z: -1.85, r: 0.5 });
  floorStraw(c, penRand, stileX + 0.4, gateX - 0.5, low ? 260 : 420);
  const sleeper = (level.foes || []).find((f) => f.route?.kind === "sleep");
  if (sleeper) strawBed(c, penRand, sleeper.x, L.far);
  bale(c, penRand, 7.2, -3.4, { round: false, yaw: 0.15 });
  bale(c, penRand, 7.0, -3.45, { round: false, yaw: -0.1, y: heightAt(7.0, -3.45) + 0.44 });
  bale(c, penRand, 11.4, -3.3, { round: false, yaw: 0.3 });
  bale(c, penRand, 13.3, -4.4, { round: true, yaw: 0.9 });
  flail(c, 10.6, -2.05, 0.18);
  shock(c, penRand, 5.0, -3.2, 1.8);

  // --- the lych-gate past the lane's end, and the churchyard behind it
  const lychX = L.maxX + 0.15;
  const shoe = lychGate(c, rng(1001), lychX, lychX + 1.6);
  const yard = rng(1002);
  wall(c, yard, lychX + 1.85, lychX + 10, -2.5, { crumbleAt: "right" });
  for (const [x, z, kind, w, h] of [[lychX + 2.6, -3.6, "gothic", 0.5, 0.85], [lychX + 4.2, -4.4, "round", 0.55, 0.7], [lychX + 5.6, -3.4, "shouldered", 0.6, 0.95], [lychX + 7.4, -4.9, "broken", 0.5, 0.5], [lychX + 3.0, -6.0, "round", 0.6, 0.75]]) headstone(c, yard, x, z, kind, w, h);
  yew(c, yard, lychX + 5.0, -7.2, 4.2);
  deadTree(c, rng(1003), lychX + 8.5, -5.0, 5.5, { lean: -0.1, girth: 0.22, depth: 2 });

  // --- the far end behind him: the field gate that shuts the lane, a hedge beyond it
  fieldGate(c, rng(1101), L.minX - 0.4, -1);
  hedge(c, rng(1102), L.minX - 6, L.minX - 1.2, -1.95, 1.5, { depth: 0.9, colour: K.hedgerow, twigs: 10 });
  deadTree(c, rng(1103), L.minX - 2.5, -3.6, 5.8, { lean: 0.15, girth: 0.25, depth: 2 });

  // --- the furrows: a painted sign where the dark stretch begins, the tall hedgerow behind it
  // and the trees whose shadows fall across the lane
  const dark = (level.zones || []).find((zn) => zn.light < 0.8) || { from: -19, to: -10 };
  paintedSign(c, rng(1201), dark.from, -1.6);
  // The hedgerow stands close behind the lane: on the high tier its moon shadow lies across the
  // far lanes (the moon is behind it), which is what makes this stretch the dark one.
  hedge(c, rng(1202), dark.from + 0.45, dark.to - 0.6, -2.55, 2.4, { depth: 1.0, colour: K.hedgerow, twigs: 10 });
  deadTree(c, rng(1203), dark.from + 2.4, -3.5, 5.2, { lean: 0.2, girth: 0.24, depth: 2 });
  deadTree(c, rng(1204), dark.from + 6.8, -3.7, 4.6, { lean: -0.12, girth: 0.2, depth: 2 });

  // --- the dyke: the line of the fence runs on into the field, weeds along the ditch
  for (const x of [-8.2, -6.6, -3.2]) weeds(c, rand, x, -2.0 + rand.range(-0.2, 0.2), { n: 6, h: 0.7, color: shade(C.stubble, 0.55), tip: C.straw });
  stone(c, rand, -6.2, -1.9, 0.14);
  bale(c, rand, -2.6, -3.6, { round: true, yaw: 0.4 });

  // --- the lych path: a few old stones along the way, weeds
  for (const [x, z, r] of [[17.2, -1.9, 0.12], [21.6, -2.0, 0.16], [23.3, -1.75, 0.1]]) stone(c, rand, x, z, r);
  headstone(c, rand, 22.4, -2.9, "broken", 0.45, 0.45, { color: mix(C.stone, C.earth, 0.3) });
  weeds(c, rand, 18.0, -2.4, { n: 7, h: 0.8 });
  weeds(c, rand, 23.9, -2.3, { n: 6, h: 0.7 });

  // --- the near edge: low dark things that slide past the camera (none taller than the line
  // to the cast's feet), and two trees well away from where anything happens
  for (const x of [-24.6, -20.2, -15.2, -11.6, -6.4, -1.8, 2.6, 12.2, 17.6, 21.4, 27.8]) weeds(c, rand, x + rand.range(-0.4, 0.4), rand.range(2.8, 3.6), { n: rand.int(5, 8), h: rand.range(0.5, 0.85) });
  for (const [x, z, r] of [[-22.8, 2.6, 0.13], [-13.2, 2.9, 0.16], [-3.4, 2.7, 0.12], [6.4, 3.3, 0.15], [19.6, 2.8, 0.14]]) stone(c, rand, x, z, r, mix(C.stone, C.earth, 0.6));
  deadTree(c, rng(1301), L.minX - 3.6, 3.4, 5.6, { lean: 0.2, girth: 0.26, color: C.iron, depth: 2 });
  deadTree(c, rng(1302), L.maxX + 4.6, 3.3, 6.0, { lean: -0.18, girth: 0.28, color: C.iron, depth: 2 });

  // --- out in the field: shocks, a few fences and trees in the mist
  const far = rng(1401);
  const shocks = [[-29, -7.5], [-23.5, -9.6], [-19.5, -6.2], [-12.5, -9.0], [-6.5, -7.6], [-1.0, -10.2], [3.0, -6.4], [9.5, -8.6], [15.6, -7.0], [21.0, -9.8], [27.6, -10.4], [33.0, -8.0]];
  for (const [x, z] of low ? shocks.filter((_, i) => i % 2 === 0) : shocks) shock(c, far, x, z, far.range(1.7, 2.0));
  fence(c, far, -27.5, -6.2, -21.0, -5.4, { height: 0.95, gone: 0.4, color: C.woodPale });
  fence(c, far, -2.5, -5.0, 3.0, -5.6, { height: 0.95, gone: 0.45, color: C.woodPale });
  if (!low) fence(c, far, 16.6, -5.4, 22.4, -4.8, { height: 0.9, gone: 0.5, color: C.woodPale });
  deadTree(c, rng(1402), -15.0, -9.8, 6.0, { lean: 0.1, girth: 0.22, depth: 2 });
  deadTree(c, rng(1403), 5.6, -10.6, 6.5, { lean: -0.15, girth: 0.24, depth: 2 });
  if (!low) deadTree(c, rng(1404), 19.4, -9.0, 5.0, { lean: 0.12, girth: 0.2, depth: 2 });
  for (const [x, z] of [[-17, -6.6], [-9.6, -5.8], [-4.2, -4.4], [4.4, -5.0], [12.6, -6.2], [24.0, -5.8], [30.4, -6.6]]) weeds(c, far, x, z, { n: 6, h: 0.7, color: shade(C.stubble, 0.55), tip: C.straw });

  const beacons = lamps.map(({ lamp }) => ({ x: lamp.x, z: lamp.z, height: lamp.height, radius: lamp.radius, end: !!lamp.end, lit: false, k: 0 }));
  return makeControls({ lamps, beacons, posts, decoys, gate, shoe, lych: new THREE.Vector3(lychX + 0.8, 0, 0), start: level.start });
}

// The working parts: flames, gate, and the lights and halos the lamps turn on.
function makeControls({ lamps, beacons, posts, decoys, gate, shoe, lych, start }) {
  let flame = null, glintColour = null, leaf = null, bar = null;
  const base = lamps.map((l) => l.glints.map(() => new THREE.Color()));
  const m = new THREE.Matrix4();
  const state = gate ? { x: gate.barrier.x, z: 0, open: 0, lift: 0, height: GATE.height, skew: GATE.skew, hinge: gate.hinge, latch: gate.latch } : null;

  function setBeacon(i, k) {
    const b = beacons[i], l = lamps[i];
    if (!b) return;
    k = Math.min(1.5, Math.max(0, Number(k) || 0));
    b.k = k;
    b.lit = k > 0;
    l.source.power = k * BEACON_POWER;
    if (flame) {
      m.makeScale(k, k, k).setPosition(l.flame);
      flame.setMatrixAt(i, m);
      flame.instanceMatrix.needsUpdate = true;
    }
    if (glintColour) {
      const a = glintColour.array, g = Math.min(1, k);
      for (let j = 0; j < l.glints.length; j++) {
        const at = l.glints[j] * 3, c = base[i][j];
        a[at] = c.r * g;
        a[at + 1] = c.g * g;
        a[at + 2] = c.b * g;
      }
      glintColour.needsUpdate = true;
    }
  }

  function setGate(open = 0, lift = 0) {
    if (!state) return;
    open = clamp01(open);
    lift = clamp01(lift);
    state.open = open;
    state.lift = lift;
    if (!leaf) return;
    const rise = open > 0 ? 1 : lift;
    bar.rotation.set(rise * GATE.barLift + smooth(open / 0.35) * GATE.barUp, GATE.skew, 0);
    leaf.rotation.y = GATE.skew + smooth((open - 0.1) / 0.9) * GATE.swing;
    bar.updateMatrix();
    leaf.updateMatrix();
  }

  return {
    beacons,
    posts,
    decoys,
    gate: state,
    setBeacon,
    setGate,
    spots: {
      start: new THREE.Vector3(start.x, 0, 0),
      lamps: beacons.map((b) => new THREE.Vector3(b.x, heightAt(b.x, b.z), b.z)),
      posts: posts.map((p) => new THREE.Vector3(p.x, heightAt(p.x, p.z), p.z)),
      decoys: decoys.map((d) => new THREE.Vector3(d.x, heightAt(d.x, d.z), d.z)),
      gate: new THREE.Vector3(state ? state.x : 0, 0, 0),
      lych: lych,
      shoe,
    },
    /** The lamps' flames as one instanced mesh (all dead until setBeacon). */
    flames(time) {
      const g = flameGeometry();
      g.setAttribute("iPhase", new THREE.InstancedBufferAttribute(Float32Array.from(lamps, (l) => l.source.phase), 1));
      flame = new THREE.InstancedMesh(g, flameMaterial(time), lamps.length);
      flame.name = "fallow-flames";
      flame.frustumCulled = false;
      for (let i = 0; i < lamps.length; i++) setBeacon(i, beacons[i].k);
      return flame;
    },
    /** The gate's leaf and drop-bar (lit material, receive shadows, cast none), or [] without a gate. */
    gateMeshes(lit) {
      if (!gate) return [];
      leaf = new THREE.Mesh(gate.leaf.build()[0], lit);
      leaf.name = "fallow-gate-leaf";
      leaf.position.copy(gate.hinge);
      bar = new THREE.Mesh(gate.bar.build()[0], lit);
      bar.name = "fallow-gate-bar";
      bar.position.copy(gate.pin);
      bar.rotation.order = "YXZ";
      setGate(state.open, state.lift);
      return [leaf, bar];
    },
    /** The glint mesh's colours: the lamps' halos, pool and sparks are scaled by their lamp's k. */
    bindGlints(attribute) {
      glintColour = attribute;
      const a = attribute.array;
      lamps.forEach((l, i) => l.glints.forEach((g, j) => base[i][j].setRGB(a[g * 3], a[g * 3 + 1], a[g * 3 + 2])));
      for (let i = 0; i < lamps.length; i++) setBeacon(i, beacons[i].k);
    },
  };
}
