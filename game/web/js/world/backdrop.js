// Everything behind the field: the sky (gradient, moon, clouds), the stars, and the distance as
// five paper-cut layers standing one behind another like the flats of a toy theatre. Each layer
// is a flat silhouette in one colour, lighter and bluer the farther it is, fading into mist at
// its foot; the gaps between them give real parallax when the camera travels.
//
//   layer 0  the hedge at the field's edge: bare trees at both ends, leaning posts, a signpost
//   layer 1  the windmill with torn sails (they turn: a mesh of their own), the churchyard hill,
//            another scarecrow still at his post, the first cottages
//   layer 2  the village (crooked houses, lit windows) on the right, the church with its bent
//            steeple on the left, woods
//   layer 3  far farms and a comb of small trees
//   layer 4  jagged hills, low under the moon

import * as THREE from "three";
import { PALETTE } from "../render/palette.js";
import { rng, lerp, smooth } from "./build.js";
import { heightAt, GROUND } from "./ground.js";
import { skyMaterial, starMaterial, col } from "./shading.js";

const DEG = Math.PI / 180;
/** Where the moon is: 20° left of straight back, low; and how big (angular radius). */
export const MOON = { azimuth: -20 * DEG, elevation: 7.7 * DEG, radius: 4.8 * DEG };

/** The unit vector towards a point of the sky (azimuth from −Z towards +X, elevation up). */
export function skyDirection(azimuth, elevation, out = new THREE.Vector3()) {
  return out.set(Math.sin(azimuth) * Math.cos(elevation), Math.sin(elevation), -Math.cos(azimuth) * Math.cos(elevation));
}

/** The sky cube: 12 triangles, drawn last of the opaque things. */
export function buildSky(time) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 2), skyMaterial(time, skyDirection(MOON.azimuth, MOON.elevation), MOON.radius));
  mesh.frustumCulled = false;
  mesh.renderOrder = 1000;
  mesh.matrixAutoUpdate = false;
  return mesh;
}

/** Stars over the half of the sky the cameras look at: sparse near the horizon, none on the moon. */
export function buildStars(time, count) {
  const rand = rng(8128);
  const moon = skyDirection(MOON.azimuth, MOON.elevation);
  const tints = PALETTE.stars.map(col);
  const pos = [], colour = [], star = [];
  const d = new THREE.Vector3(), c = new THREE.Color();
  while (pos.length < count * 3) {
    const elevation = Math.asin(rand.range(Math.sin(3 * DEG), Math.sin(80 * DEG)));
    skyDirection(rand.range(-115, 115) * DEG, elevation, d);
    const fromMoon = d.angleTo(moon);
    if (fromMoon < MOON.radius * 1.25) continue;
    const big = rand() < 0.07;
    const dim = smooth((elevation / DEG - 3) / 16) * lerp(0.35, 1, smooth((fromMoon - MOON.radius) / 0.3));
    c.copy(rand.pick(tints)).multiplyScalar(dim * (big ? 1 : rand.range(0.35, 0.9)));
    pos.push(d.x, d.y, d.z);
    colour.push(c.r, c.g, c.b);
    star.push(big ? rand.range(3.2, 4.4) : rand.range(1.4, 2.6), rand());
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("aColor", new THREE.Float32BufferAttribute(colour, 3));
  g.setAttribute("aStar", new THREE.Float32BufferAttribute(star, 2));
  const material = starMaterial(time);
  const points = new THREE.Points(g, material);
  points.frustumCulled = false;
  points.renderOrder = -10; // first of the see-through things: the mist drifts in front of it
  const size = new THREE.Vector2();
  points.onBeforeRender = (renderer) => {
    material.uniforms.uScale.value = renderer.getDrawingBufferSize(size).y / 600;
  };
  return points;
}

// ---------------------------------------------------------------- paper-cut shapes

/** Collects flat shapes (triangles in an XY plane at the current layer's z) for the flats material. */
class Flats {
  constructor() {
    this.p = [];
    this.c = [];
    this.m = [];
  }

  /** What follows is drawn at depth z in `color`, misted by `mist` = [fullBelowY, noneAboveY, amount]. */
  layer(z, color, mist, flick = 0) {
    this.z = z, this.color = color, this.mist = mist, this.flick = flick;
    return this;
  }

  tri(ax, ay, bx, by, cx, cy) {
    const { z, color: c, mist: m } = this;
    this.p.push(ax, ay, z, bx, by, z, cx, cy, z);
    for (let i = 0; i < 3; i++) this.c.push(c.r, c.g, c.b), this.m.push(m[0], m[1], m[2], this.flick);
  }

  quad(a, b, c, d) {
    this.tri(a[0], a[1], b[0], b[1], c[0], c[1]);
    this.tri(a[0], a[1], c[0], c[1], d[0], d[1]);
  }

  /** A convex shape from its corners. */
  fan(pts) {
    for (let i = 1; i < pts.length - 1; i++) this.tri(pts[0][0], pts[0][1], pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1]);
  }

  /** A ribbon along `spine` with the given width at each point (a bent steeple, a trunk, a rail). */
  strip(spine, widths) {
    const side = spine.map((p, i) => {
      const a = spine[Math.max(0, i - 1)], b = spine[Math.min(spine.length - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, w = (Array.isArray(widths) ? widths[i] : widths) / 2;
      return [[p[0] - (dy / l) * w, p[1] + (dx / l) * w], [p[0] + (dy / l) * w, p[1] - (dx / l) * w]];
    });
    for (let i = 0; i < spine.length - 1; i++) this.quad(side[i][0], side[i][1], side[i + 1][1], side[i + 1][0]);
  }

  /** A band of ground: from the contour y = fn(x) down out of sight. */
  ridge(x0, x1, step, fn) {
    for (let x = x0; x < x1; x += step) this.quad([x, fn(x)], [x + step, fn(x + step)], [x + step, -6], [x, -6]);
  }

  get triangles() {
    return this.p.length / 9;
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute("aColor", new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute("aMist", new THREE.Float32BufferAttribute(this.m, 4));
    return g;
  }
}

// A bare tree: every limb a tapering sliver that forks into two or three.
function bareTree(f, rand, x, y, h, lean = 0, depth = 4) {
  const limb = (x0, y0, angle, len, w, left) => {
    const x1 = x0 + Math.sin(angle) * len, y1 = y0 + Math.cos(angle) * len;
    const w1 = left > 0 ? w * 0.62 : w * 0.12, px = Math.cos(angle) / 2, py = -Math.sin(angle) / 2;
    f.quad([x0 - px * w, y0 - py * w], [x0 + px * w, y0 + py * w], [x1 + px * w1, y1 + py * w1], [x1 - px * w1, y1 - py * w1]);
    if (left <= 0) return;
    const forks = rand() < 0.3 ? 3 : 2;
    for (let i = 0; i < forks; i++) {
      const turn = (i % 2 ? 1 : -1) * rand.range(0.25, 0.8) + (i === 2 ? rand.range(-0.2, 0.2) : 0);
      limb(x1, y1, angle * 0.8 + turn, len * rand.range(0.58, 0.8), w1, left - 1);
    }
  };
  limb(x, y - 0.5, lean, h * 0.4, h * 0.05, depth);
}

// A crooked house: a body that leans and is wider at the top, a steep roof with its ridge off
// centre, a bent chimney, and windows that lean with the wall. Returns nothing; draws at f's layer.
function house(f, rand, x, y, w, h, { lean = rand.range(-0.14, 0.14), roof = rand.range(0.6, 1.0), windows = 2, glow = PALETTE.glow.window, tall = false } = {}) {
  const layer = { z: f.z, color: f.color, mist: f.mist };
  const topW = w * rand.range(1.0, 1.22), tx = x + lean * h;
  const bl = [x - w / 2, y], br = [x + w / 2, y], tl = [tx - topW / 2, y + h], tr = [tx + topW / 2, y + h * rand.range(0.95, 1.03)];
  f.quad([bl[0], y - 3], [br[0], y - 3], tr, tl);
  const eave = topW * 0.16, rh = h * roof;
  const apex = [tx + topW * rand.range(-0.22, 0.22) + lean * rh * 1.5, y + h + rh];
  f.fan([[tl[0] - eave, tl[1] - 0.25], [tr[0] + eave, tr[1] - 0.3], apex]);
  if (tall) {
    // A roof that carries on into a kinked spike.
    const k = rand.sign();
    f.strip([[apex[0], apex[1] - rh * 0.3], [apex[0] + k * 0.15, apex[1] + rh * 0.25], [apex[0] + k * 0.75, apex[1] + rh * 0.5]], [topW * 0.3, topW * 0.12, 0.05]);
  }
  // The chimney, part way up the roof, with a cap.
  const cs = rand.sign(), cx = tx + cs * topW * 0.26, cy = y + h + rh * 0.25, ch = rh * rand.range(0.5, 0.8), cl = rand.range(-0.2, 0.2);
  f.strip([[cx, cy], [cx + cl * ch * 0.5, cy + ch * 0.6], [cx + cl * ch * 1.4, cy + ch]], [w * 0.13, w * 0.11, w * 0.12]);
  f.strip([[cx + cl * ch * 1.4 - w * 0.1, cy + ch], [cx + cl * ch * 1.4 + w * 0.1, cy + ch + 0.05]], 0.22);
  // Windows: u across the wall (-0.5..0.5), v up it (0..1); four panes with the wall showing between.
  const on = (u, v) => {
    const a = [lerp(bl[0], br[0], u + 0.5), y], b = [lerp(tl[0], tr[0], u + 0.5), lerp(tl[1], tr[1], u + 0.5)];
    return [lerp(a[0], b[0], v), lerp(a[1], b[1], v)];
  };
  const spots = [[-0.22, 0.62], [0.2, 0.3], [0.22, 0.68], [-0.2, 0.26], [0, 0.85]];
  for (let i = 0; i < windows; i++) {
    const [u, v] = spots[(i + Math.floor(rand() * 5)) % 5];
    const ww = rand.range(0.06, 0.085), wh = (ww * w * rand.range(1.2, 1.7)) / h, gap = 0.01;
    f.layer(layer.z + 0.08, col(rand() < 0.8 ? glow : PALETTE.glow.windowGreen).multiplyScalar(rand.range(0.6, 0.9)), [0, 1, 0], rand() < 0.35 ? rand.range(0.1, 1) : 0);
    for (const [su, sv] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const u0 = u + (su < 0 ? -ww : gap), u1 = u + (su < 0 ? -gap : ww), v0 = v + (sv < 0 ? -wh : gap * 2), v1 = v + (sv < 0 ? -gap * 2 : wh);
      f.quad(on(u0, v0), on(u1, v0), on(u1, v1), on(u0, v1));
    }
    f.layer(layer.z, layer.color, layer.mist);
  }
}

// The church: a nave, a tower, and a steeple that has given up on straight.
function church(f, rand, x, y) {
  const layer = { z: f.z, color: f.color, mist: f.mist };
  f.quad([x - 0.4, y - 3], [x + 5.6, y - 3], [x + 5.8, y + 2.3], [x - 0.3, y + 2.5]);
  f.fan([[x - 0.9, y + 2.4], [x + 6.3, y + 2.2], [x + 3.0, y + 4.0]]);
  const lean = -0.07, tw = 2.3, th = 4.4, tx = x - 1.3;
  f.quad([tx - tw / 2, y - 3], [tx + tw / 2, y - 3], [tx + tw / 2 + lean * th + 0.15, y + th], [tx - tw / 2 + lean * th - 0.15, y + th]);
  const sx = tx + lean * th, sy = y + th;
  f.strip([[sx, sy - 0.2], [sx - 0.08, sy + 1.2], [sx + 0.1, sy + 2.3], [sx + 0.6, sy + 3.2], [sx + 0.82, sy + 3.9]], [tw * 1.25, tw * 0.74, tw * 0.42, tw * 0.2, 0.04]);
  // A weathervane instead of anything holy, and it points the wrong way.
  f.strip([[sx + 0.82, sy + 3.8], [sx + 0.92, sy + 4.5]], 0.07);
  f.fan([[sx + 0.45, sy + 4.36], [sx + 1.4, sy + 4.22], [sx + 0.95, sy + 4.5]]);
  // One tall window, lit a sickly green, and warm ones along the nave.
  f.layer(layer.z + 0.08, col(PALETTE.glow.windowGreen).multiplyScalar(0.85), [0, 1, 0], 0.37);
  const wx = tx + lean * 2.2;
  f.fan([[wx - 0.28, y + 1.5], [wx + 0.28, y + 1.5], [wx + 0.28, y + 2.7], [wx, y + 3.2], [wx - 0.28, y + 2.7]]);
  f.layer(layer.z + 0.08, col(PALETTE.glow.window).multiplyScalar(0.8), [0, 1, 0]);
  for (const dx of [1.5, 3.0, 4.5]) f.fan([[x + dx - 0.2, y + 0.7], [x + dx + 0.2, y + 0.7], [x + dx + 0.2, y + 1.45], [x + dx, y + 1.75], [x + dx - 0.2, y + 1.45]]);
  f.layer(layer.z, layer.color, layer.mist);
}

// A scarecrow still on duty, far off: the one who did not climb down.
function farScarecrow(f, x, y) {
  f.strip([[x, y - 1], [x + 0.12, y + 2.5]], 0.14);
  f.strip([[x - 1.05, y + 1.72], [x + 1.2, y + 1.98]], 0.1);
  f.fan([[x - 0.3, y + 1.9], [x + 0.5, y + 1.95], [x + 0.42, y + 0.8], [x - 0.1, y + 0.7]]); // the coat
  f.fan([[x - 1.0, y + 1.75], [x - 0.5, y + 1.86], [x - 0.75, y + 1.1]]); // sleeves hanging
  f.fan([[x + 0.72, y + 1.95], [x + 1.18, y + 2.0], [x + 1.05, y + 1.3]]);
  f.fan([[x - 0.12, y + 2.1], [x + 0.14, y + 1.98], [x + 0.36, y + 2.16], [x + 0.3, y + 2.46], [x + 0.04, y + 2.52], [x - 0.14, y + 2.36]]); // head, lolling
  f.fan([[x - 0.42, y + 2.44], [x + 0.62, y + 2.56], [x + 0.14, y + 3.02]]); // hat
}

/** The windmill's sails about their hub at the origin; four of them, none whole. */
function buildRotor(color, mist) {
  const f = new Flats().layer(0, color, mist);
  const sails = [
    { len: 3.2, turn: 0, cloth: [1, 1, 0.5, 0, 1, 1, 0.5] },
    { len: 3.0, turn: 0.09, cloth: [0, 0.5, 1, 1, 0.5, 0] },
    { len: 2.0, turn: -0.07, cloth: [1, 0.5, 0] },
    { len: 3.1, turn: 0.13, cloth: [0.5, 0, 0, 0.5, 1, 1, 0.5] },
  ];
  sails.forEach((sail, k) => {
    const a = k * (Math.PI / 2) + sail.turn, cs = Math.cos(a), sn = Math.sin(a);
    const at = (x, y) => [x * cs - y * sn, x * sn + y * cs];
    const quad = (x0, y0, x1, y1) => f.quad(at(x0, y0), at(x1, y0), at(x1, y1), at(x0, y1));
    const W = 0.82, y0 = 0.7, bays = sail.cloth.length, dy = (sail.len - y0) / bays;
    f.quad(at(-0.07, 0), at(0.07, 0), at(0.035, sail.len), at(-0.035, sail.len)); // the spar
    quad(W - 0.03, y0, W + 0.03, sail.len); // the outer rail
    for (let i = 0; i <= bays; i++) quad(0, y0 + i * dy - 0.025, W, y0 + i * dy + 0.025);
    sail.cloth.forEach((cover, i) => {
      const b0 = y0 + i * dy, b1 = b0 + dy;
      if (cover === 1) quad(0, b0, W, b1);
      else if (cover > 0) {
        // Torn: a rag hanging from one corner, another from the far bar.
        f.fan([at(0, b0), at(W * 0.85, b0), at(W * 0.3, b0 + dy * 0.55), at(0, b1)]);
        f.fan([at(W, b1), at(W, b0 + dy * 0.35), at(W * 0.62, b1)]);
      }
    });
  });
  f.fan([[-0.2, -0.18], [0.2, -0.18], [0.25, 0.16], [0, 0.28], [-0.25, 0.16]]); // the hub
  return f;
}

/**
 * The five layers as one geometry, and the windmill's rotor as another with where it goes:
 * { geometry, rotor: { geometry, position }, triangles }.
 */
export function buildFlats() {
  const rand = rng(2718);
  const colours = PALETTE.flats.map(col);
  const f = new Flats();
  const bump = (t) => Math.exp(-t * t);
  const eyeY = 1.4; // contours are planned as angles above eye level seen from the lane

  // Layer 0: the hedge behind the field. Its foot follows the ground's back edge exactly.
  const z0 = GROUND.minZ - 0.5;
  const hedge = (x) => heightAt(x, GROUND.minZ) + 0.42 + 0.16 * (Math.sin(x * 0.9) + Math.sin(x * 2.3 + 1)) + 0.3 * smooth((Math.abs(x) - 12) / 10);
  f.layer(z0, colours[0], [0.9, 3.4, 0.7]);
  f.ridge(-72, 72, 0.8, hedge);
  for (const [x, h, lean] of [[-38, 8.5, 0.1], [-31.5, 6.5, -0.15], [-26, 9, 0.05], [-19.5, 5.5, 0.2], [-15, 7.2, -0.1], [15.5, 6, 0.14], [19, 8.2, -0.08], [25.5, 6.2, 0.18], [30, 9, -0.12], [37, 7, 0.06], [46, 8, -0.1], [-47, 7.5, 0.1]]) bareTree(f, rand, x, hedge(x), h, lean, 5);
  for (let x = -11; x < 13; x += rand.range(1.1, 1.9)) {
    if (rand() < 0.25) continue;
    const hh = rand.range(0.45, 0.8), l = rand.range(-0.12, 0.12);
    f.strip([[x, hedge(x) - 0.3], [x + l, hedge(x) + hh]], 0.1);
  }
  const sp = 16.8; // a signpost whose arms disagree
  f.strip([[sp, hedge(sp) - 0.3], [sp + 0.1, hedge(sp) + 1.5], [sp - 0.02, hedge(sp) + 2.3]], [0.13, 0.11, 0.09]);
  f.fan([[sp - 0.05, hedge(sp) + 1.75], [sp + 0.95, hedge(sp) + 1.95], [sp + 1.2, hedge(sp) + 1.8], [sp + 0.92, hedge(sp) + 1.62], [sp - 0.05, hedge(sp) + 1.5]]);
  f.fan([[sp + 0.1, hedge(sp) + 2.15], [sp + 0.08, hedge(sp) + 1.92], [sp - 0.8, hedge(sp) + 2.05], [sp - 1.05, hedge(sp) + 2.24], [sp - 0.78, hedge(sp) + 2.36]]);

  // Layer 1: the windmill on the right, the churchyard hill on the left, bare ground between.
  const z1 = -25, d1 = 9 - z1, millX = 24;
  const rise1 = (x) => eyeY + d1 * Math.tan((1.5 + 0.5 * Math.sin(x * 0.09 + 1) + 0.2 * Math.sin(x * 0.31)) * DEG) + 2.0 * bump((x + 30) / 9) + 0.7 * bump((x - millX) / 6);
  const mist1 = [1.6, 6.5, 0.82];
  f.layer(z1, colours[1], mist1);
  f.ridge(-84, 84, 1.2, rise1);
  const my = rise1(millX) - 0.3, mh = 4.2, ml = 0.08;
  f.quad([millX - 1.5, my - 3], [millX + 1.5, my - 3], [millX + 0.95 + ml * mh, my + mh], [millX - 0.95 + ml * mh, my + mh]);
  f.fan([[millX - 1.1 + ml * mh, my + mh - 0.1], [millX + 1.1 + ml * mh, my + mh - 0.1], [millX + 0.85 + ml * mh, my + mh + 0.75], [millX + 0.1 + ml * mh, my + mh + 1.2], [millX - 0.75 + ml * mh, my + mh + 0.65]]);
  f.strip([[millX - 1.85 + ml * 1.5, my + 1.5], [millX + 1.85 + ml * 1.5, my + 1.58]], 0.11); // the gallery
  for (let i = -3; i <= 3; i++) f.strip([[millX + i * 0.58 + ml * 1.5, my + 1.5], [millX + i * 0.6 + ml * 1.5, my + 1.98]], 0.05);
  f.strip([[millX - 1.6, my + 0.2], [millX - 1.2 + ml * 1.5, my + 1.5]], 0.07); // its props
  f.strip([[millX + 1.9, my + 0.2], [millX + 1.3 + ml * 1.5, my + 1.5]], 0.07);
  for (const [x, w, h, o] of [[36, 3.8, 2.9, { lean: -0.12, windows: 1 }], [42.5, 4.4, 3.3, { lean: 0.12, windows: 2, tall: true }], [49.5, 3.6, 2.8, { lean: 0.08, windows: 1 }], [57, 4.2, 3.2, { lean: -0.1, windows: 1 }], [-52, 4.2, 3.0, { lean: 0.1, windows: 1 }], [-60, 4.6, 3.4, { lean: -0.12, windows: 1 }]]) house(f, rand, x, rise1(x) - 0.2, w, h, { ...o, roof: rand.range(0.6, 0.85) });
  for (const [x, h] of [[-44, 6.5], [-37, 5.2], [-22, 4.6], [-15.5, 3.4], [-9, 2.4], [10.5, 2.6], [30.5, 4.6], [64, 6], [69, 5]]) bareTree(f, rand, x, rise1(x), h, rand.range(-0.2, 0.2), 4);
  farScarecrow(f, 15.4, rise1(15.4));
  // Graves and railings on the hill, small and askew.
  for (let x = -36.5; x < -23.5; x += rand.range(0.9, 1.7)) {
    const y = rise1(x), t = rand.range(-0.2, 0.2), hh = rand.range(0.6, 1.2), ww = rand.range(0.45, 0.7);
    f.quad([x - ww / 2, y - 0.3], [x + ww / 2, y - 0.3], [x + ww / 2 + t * hh, y + hh], [x - ww / 2 + t * hh, y + hh]);
    if (rand() < 0.6) f.fan([[x - ww / 2 + t * hh, y + hh], [x + ww / 2 + t * hh, y + hh], [x + t * (hh + 0.3), y + hh + ww * 0.45]]);
  }
  for (let x = -22.5; x < -17; x += 0.42) f.strip([[x, rise1(x) - 0.2], [x + rand.range(-0.05, 0.05), rise1(x) + rand.range(0.9, 1.1)]], 0.06);
  f.strip([[-22.6, rise1(-22.6) + 0.7], [-17, rise1(-17) + 0.72]], 0.06);
  f.layer(z1 + 0.08, col(PALETTE.glow.window).multiplyScalar(0.75), [0, 1, 0], 0.6);
  f.fan([[millX - 0.16 + ml * 2.7, my + 2.6], [millX + 0.16 + ml * 2.7, my + 2.6], [millX + 0.16 + ml * 3.1, my + 3.1], [millX - 0.16 + ml * 3.1, my + 3.1]]);

  // Layer 2: the village on the right with the church on the left, woods, an open middle.
  const z2 = -39, d2 = 9 - z2;
  const rise2 = (x) => eyeY + d2 * Math.tan((2.6 + 0.6 * Math.sin(x * 0.07 + 2) + 0.25 * Math.sin(x * 0.23)) * DEG) + 0.5 * bump((x + 31) / 10);
  f.layer(z2, colours[2], [2.4, 9, 0.86]);
  f.ridge(-104, 104, 1.6, rise2);
  church(f, rand, -31, rise2(-31) - 0.2);
  const village = [[16.5, 3.6, 3.0], [21.5, 4.4, 3.8, { tall: true }], [27, 3.8, 3.1], [32.5, 4.6, 3.6], [38, 3.6, 3.0, { tall: true }], [43.5, 4.2, 3.7], [49.5, 3.8, 3.0], [56, 4.4, 3.4], [63, 3.8, 3.2, { tall: true }], [70, 4.2, 3.0]];
  for (const [x, w, h, o] of village) house(f, rand, x, rise2(x) - 0.2, w, h, { windows: rand.int(1, 2), roof: rand.range(0.6, 0.9), ...o });
  for (let x = -98; x < 98; x += rand.range(2.2, 4.4)) {
    if ((x > -40 && x < -20) || Math.abs(x + 2) < 10 || (x > 13 && x < 73)) continue;
    bareTree(f, rand, x, rise2(x), rand.range(3.6, 6.8) * (Math.abs(x) < 20 ? 0.7 : 1), rand.range(-0.2, 0.2), 3);
  }

  // Layer 3: far farms and a comb of small trees along the rise.
  const z3 = -57, d3 = 9 - z3;
  const rise3 = (x) => eyeY + d3 * Math.tan((3.5 + 0.55 * Math.sin(x * 0.05 + 0.5) + 0.25 * Math.sin(x * 0.17 + 2)) * DEG);
  f.layer(z3, colours[3], [3.5, 12, 0.9]);
  f.ridge(-128, 128, 2, rise3);
  house(f, rand, -62, rise3(-62) - 0.2, 6, 4.2, { lean: 0.08, windows: 1 });
  house(f, rand, 84, rise3(84) - 0.2, 5.5, 4.8, { lean: -0.1, windows: 1 });
  house(f, rand, 47, rise3(47) - 0.2, 5, 4.4, { lean: 0.1, windows: 1, tall: true });
  for (let x = -124; x < 124; x += rand.range(2.5, 5)) {
    if (Math.abs(x + 62) < 6 || Math.abs(x - 84) < 6 || Math.abs(x - 47) < 6 || (x > -36 && x < 10)) continue;
    bareTree(f, rand, x, rise3(x), rand.range(3.5, 6), rand.range(-0.2, 0.2), 2);
  }

  // Layer 4: jagged hills. They stay low under the moon so that it sits on them, not behind.
  const z4 = -82, d4 = 9 - z4;
  const peaks = [];
  for (let x = -190; x <= 190; x += rand.range(5, 13)) {
    const underMoon = bump((x + 34) / 22);
    const angle = lerp(rand.range(5.2, 8.4), rand.range(3.6, 4.7), underMoon) * (peaks.length % 2 ? 1 : 0.8);
    peaks.push([x, eyeY + d4 * Math.tan(angle * DEG)]);
  }
  const jag = (x) => {
    let i = 0;
    while (i < peaks.length - 2 && peaks[i + 1][0] < x) i++;
    const [xa, ya] = peaks[i], [xb, yb] = peaks[i + 1];
    return lerp(ya, yb, Math.min(1, Math.max(0, (x - xa) / (xb - xa))));
  };
  f.layer(z4, colours[4], [3, 15, 0.9]);
  for (let i = 0; i < peaks.length - 1; i++) f.quad(peaks[i], peaks[i + 1], [peaks[i + 1][0], -6], [peaks[i][0], -6]);
  // A second, nearer ridge of the same hills gives the range some depth.
  f.layer(z4 + 12, colours[4].clone().lerp(colours[3], 0.5), [3, 13, 0.9]);
  for (let x = -170; x < 170; x += 7) f.quad([x, jag(x * 1.3 + 9) * 0.72], [x + 7, jag((x + 7) * 1.3 + 9) * 0.72], [x + 7, -6], [x, -6]);

  const rotor = buildRotor(colours[1], mist1);
  const triangles = f.triangles + rotor.triangles;
  return { geometry: f.build(), rotor: { geometry: rotor.build(), position: new THREE.Vector3(millX + ml * (mh + 0.5) + 0.08, my + mh + 0.45, z1 + 0.3) }, triangles };
}
