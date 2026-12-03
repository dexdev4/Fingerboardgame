// Preview characters for trying out animations: a realistic human, a cartoon cat and an anime
// girl (plus the plain mannequin in mannequin.js). Built procedurally from sculpted tubes and
// blobs in the rest pose (T-pose), so no model files are needed, and skinned to the same 22-bone
// rig every take is solved onto: limbs blend smoothly between bones at the joints.
//
// Coordinates follow the rig: metres, Y up, facing +Z, the character's left is +X.

import * as THREE from "three";
import { BONE_INDEX as B, BONES, CHILDREN, END_SITES, REST_POSITIONS as R } from "../motion/skeleton.js";

export const AVATARS = {
  mannequin: { label: "Mannequin" },
  human: { label: "Human" },
  cat: { label: "Cat" },
  anime: { label: "Anime" },
};

// ---- small vector helpers ([x, y, z] arrays) ------------------------------------------------
const add3 = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub3 = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul3 = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot3 = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross3 = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len3 = (a) => Math.hypot(a[0], a[1], a[2]);
const norm3 = (a) => mul3(a, 1 / (len3(a) || 1));
const clamp01 = (x) => Math.max(0, Math.min(1, x));
const smooth = (e0, e1, x) => {
  const t = clamp01((x - e0) / (e1 - e0));
  return t * t * (3 - 2 * t);
};
const SIDES = [[1, "Left"], [-1, "Right"]];

// ---- skinning weights -----------------------------------------------------------------------

/** Each bone as a segment from its joint to its child joint (or end site). */
const SEGMENTS = BONES.map(([name], b) => [R[b], END_SITES[name] ? add3(R[b], END_SITES[name]) : R[CHILDREN[b][0]]]);

function distToSegment(p, [a, b]) {
  const ab = sub3(b, a);
  const t = clamp01(dot3(sub3(p, a), ab) / (dot3(ab, ab) || 1));
  return len3(sub3(p, add3(a, mul3(ab, t))));
}

/** Inverse-distance weights among the given bones: blends over about one limb radius at a joint. */
function nearest(bones, power = 6) {
  return (p) => {
    const ws = bones.map((b) => [b, 1 / (distToSegment(p, SEGMENTS[b]) ** power + 1e-14)]);
    ws.sort((x, y) => y[1] - x[1]);
    const top = ws.slice(0, 4);
    const sum = top.reduce((s, [, w]) => s + w, 0);
    return top.map(([b, w]) => [b, w / sum]);
  };
}

/** Rigid at the top (`top` bone above y1), following `bottom` below y0: hair, skirts. */
function blendY(top, bottom, y0, y1) {
  return (p) => {
    const t = smooth(y0, y1, p[1]);
    return [[top, t], [bottom, 1 - t]];
  };
}

// ---- geometry -------------------------------------------------------------------------------

/**
 * A tube through ring centres, like a sculptor's armature. Each ring: { c: centre, w: half
 * width, d: half depth behind, f: half depth in front (+v), n: superellipse exponent (2 =
 * ellipse, higher = boxier), wave(angle) → radius multiplier }. `up` picks the ring's v ("front")
 * direction. Ends are rounded off unless cap is false.
 */
function loft(rings, o = {}) {
  const seg = o.seg ?? 20;
  const up = o.up ?? [0, 0, 1];
  const n = rings.length;
  const tan = rings.map((_, i) => norm3(sub3(rings[Math.min(n - 1, i + 1)].c, rings[Math.max(0, i - 1)].c)));
  const frames = tan.map((t) => {
    let u = cross3(t, up);
    if (len3(u) < 1e-6) u = cross3(t, [1, 0, 0]);
    u = norm3(u);
    return { u, v: cross3(u, t) };
  });
  const [capS, capE] = o.cap ?? [true, true];
  const all = rings.map((r, i) => ({ ...r, fr: frames[i] }));
  const capRings = (i, dir, L) => [0.55, 1.0, 1.35].map((th) => ({ ...rings[i], fr: frames[i], c: add3(rings[i].c, mul3(dir, L * Math.sin(th))), scale: Math.cos(th) }));
  const capLen = (i, k) => o.capLen?.[k] ?? Math.min(rings[i].w, rings[i].d ?? rings[i].w) * 0.9;
  let poleS = null;
  let poleE = null;
  if (capS) {
    const L = capLen(0, 0);
    all.unshift(...capRings(0, mul3(tan[0], -1), L).reverse());
    poleS = add3(rings[0].c, mul3(tan[0], -L));
  }
  if (capE) {
    const L = capLen(n - 1, 1);
    all.push(...capRings(n - 1, tan[n - 1], L));
    poleE = add3(rings[n - 1].c, mul3(tan[n - 1], L));
  }
  const pos = [];
  const uv = [];
  const idx = [];
  all.forEach((r, k) => {
    const s = r.scale ?? 1;
    const w = r.w * s;
    const d = (r.d ?? r.w) * s;
    const f = (r.f ?? r.d ?? r.w) * s;
    const e = 2 / (r.n ?? o.n ?? 2);
    for (let j = 0; j <= seg; j++) {
      const a = (2 * Math.PI * j) / seg;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      const m = r.wave ? r.wave(a) : 1;
      const x = Math.sign(ca) * Math.abs(ca) ** e * w * m;
      const y = Math.sign(sa) * Math.abs(sa) ** e * (sa >= 0 ? f : d) * m;
      pos.push(...add3(r.c, add3(mul3(r.fr.u, x), mul3(r.fr.v, y))));
      uv.push(j / seg, k / (all.length - 1));
    }
  });
  const row = seg + 1;
  for (let k = 0; k + 1 < all.length; k++) {
    for (let j = 0; j < seg; j++) {
      const a = k * row + j;
      const c = a + row;
      idx.push(a, c, a + 1, a + 1, c, c + 1);
    }
  }
  if (poleS) {
    const p = pos.length / 3;
    pos.push(...poleS);
    uv.push(0.5, 0);
    for (let j = 0; j < seg; j++) idx.push(p, j + 1, j);
  }
  if (poleE) {
    const p = pos.length / 3;
    pos.push(...poleE);
    uv.push(0.5, 1);
    const b = (all.length - 1) * row;
    for (let j = 0; j < seg; j++) idx.push(p, b + j, b + j + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  orientOutward(g);
  return g;
}

/** Make triangles face away from the shape's centre (mirrored or reversed tubes come out inside-out). */
function orientOutward(g) {
  const p = g.attributes.position.array;
  const idx = g.index.array;
  let cx = 0, cy = 0, cz = 0;
  const nv = p.length / 3;
  for (let i = 0; i < p.length; i += 3) {
    cx += p[i]; cy += p[i + 1]; cz += p[i + 2];
  }
  const c = [cx / nv, cy / nv, cz / nv];
  let s = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = [p[idx[t] * 3], p[idx[t] * 3 + 1], p[idx[t] * 3 + 2]];
    const b = [p[idx[t + 1] * 3], p[idx[t + 1] * 3 + 1], p[idx[t + 1] * 3 + 2]];
    const d = [p[idx[t + 2] * 3], p[idx[t + 2] * 3 + 1], p[idx[t + 2] * 3 + 2]];
    const mid = mul3(add3(add3(a, b), d), 1 / 3);
    s += dot3(cross3(sub3(b, a), sub3(d, a)), sub3(mid, c));
  }
  if (s < 0) {
    for (let t = 0; t < idx.length; t += 3) [idx[t + 1], idx[t + 2]] = [idx[t + 2], idx[t + 1]];
  }
}

/** A sphere scaled to radii r at c, optionally reshaped (deform works on the unit sphere) and rotated. */
function blob(c, r, o = {}) {
  const g = new THREE.SphereGeometry(1, o.ws ?? 28, o.hs ?? 20, 0, Math.PI * 2, o.t0 ?? 0, o.tl ?? Math.PI);
  const p = g.attributes.position;
  const m = o.rot ? new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(...o.rot)) : null;
  const v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    let q = [p.getX(i), p.getY(i), p.getZ(i)];
    if (o.deform) q = o.deform(q) || q;
    v.set(q[0] * r[0], q[1] * r[1], q[2] * r[2]);
    if (m) v.applyMatrix4(m);
    p.setXYZ(i, v.x + c[0], v.y + c[1], v.z + c[2]);
  }
  return g;
}

/** Move a three.js primitive into place. */
function place(g, pos, rot = [0, 0, 0]) {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...pos), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1)));
  return g;
}

/** A thin rod from a to b (whiskers). */
function rod(a, b, r) {
  const d = sub3(b, a);
  const g = new THREE.CylinderGeometry(r * 0.6, r, len3(d), 6);
  const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), new THREE.Vector3(...norm3(d)));
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...add3(a, mul3(d, 0.5))), q, new THREE.Vector3(1, 1, 1)));
  return g;
}

/** Smooth normals, also across UV seams and poles (vertices at the same place share a normal). */
function smoothNormals(g) {
  if (!g.index) {
    const n = g.attributes.position.count;
    g.setIndex(Array.from({ length: n }, (_, i) => i));
  }
  g.computeVertexNormals();
  const p = g.attributes.position;
  const nr = g.attributes.normal;
  const groups = new Map();
  for (let i = 0; i < p.count; i++) {
    const key = `${Math.round(p.getX(i) * 1e5)},${Math.round(p.getY(i) * 1e5)},${Math.round(p.getZ(i) * 1e5)}`;
    (groups.get(key) || groups.set(key, []).get(key)).push(i);
  }
  for (const ids of groups.values()) {
    if (ids.length < 2) continue;
    let x = 0, y = 0, z = 0;
    for (const i of ids) {
      x += nr.getX(i); y += nr.getY(i); z += nr.getZ(i);
    }
    const l = Math.hypot(x, y, z) || 1;
    for (const i of ids) nr.setXYZ(i, x / l, y / l, z / l);
  }
}

// ---- assembling a skinned character ---------------------------------------------------------

class Body {
  constructor() {
    this.parts = [];
  }

  /** bind: a bone index (rigid), a list of bones (blended by distance) or a function p → [[bone, w]]. */
  add(mat, geo, bind, outline = true) {
    const weights = typeof bind === "number" ? () => [[bind, 1]] : Array.isArray(bind) ? nearest(bind) : bind;
    this.parts.push({ mat, geo, weights, outline });
  }

  /** One geometry with a group per material (+ an inflated copy for toon outlines). */
  build(materialKeys, outline = 0) {
    const mk = (parts, inflate) => {
      const pos = [], nor = [], uv = [], si = [], sw = [], idx = [];
      const groups = [];
      for (const [mi, key] of materialKeys.entries()) {
        const start = idx.length;
        for (const part of parts.filter((q) => q.mat === key)) {
          const g = part.geo;
          if (!g.attributes.normal || !part.smoothed) {
            smoothNormals(g);
            part.smoothed = true;
          }
          const base = pos.length / 3;
          const P = g.attributes.position;
          const N = g.attributes.normal;
          const U = g.attributes.uv;
          for (let i = 0; i < P.count; i++) {
            const p = [P.getX(i), P.getY(i), P.getZ(i)];
            const n = [N.getX(i), N.getY(i), N.getZ(i)];
            pos.push(...(inflate ? add3(p, mul3(n, inflate)) : p));
            nor.push(...n);
            uv.push(U ? U.getX(i) : 0, U ? U.getY(i) : 0);
            const w = part.weights(p);
            for (let k = 0; k < 4; k++) {
              si.push(w[k]?.[0] ?? 0);
              sw.push(w[k]?.[1] ?? 0);
            }
          }
          for (const i of g.index.array) idx.push(base + i);
        }
        if (idx.length > start) groups.push([start, idx.length - start, inflate ? 0 : mi]);
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.Float32BufferAttribute(nor, 3));
      geo.setAttribute("uv", new THREE.Float32BufferAttribute(uv, 2));
      geo.setAttribute("skinIndex", new THREE.Uint16BufferAttribute(si, 4));
      geo.setAttribute("skinWeight", new THREE.Float32BufferAttribute(sw, 4));
      geo.setIndex(pos.length / 3 > 65535 ? new THREE.Uint32BufferAttribute(idx, 1) : new THREE.Uint16BufferAttribute(idx, 1));
      for (const [s, c, m] of groups) geo.addGroup(s, c, m);
      return geo;
    };
    return { geometry: mk(this.parts, 0), outline: outline ? mk(this.parts.filter((p) => p.outline), outline) : null };
  }
}

// ---- textures (drawn on canvases; skipped outside a browser) --------------------------------

function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function canvasTexture(w, h, draw, { repeat = [1, 1], color = true } = {}) {
  if (typeof document === "undefined") return null;
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(...repeat);
  if (color) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

/** Fine speckle around a base colour (skin pores, fabric). */
const speckle = (base, amount, seed, size = 1) => (g, w, h) => {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const r = rng(seed);
  for (let i = 0; i < (w * h) / (size * size) / 2; i++) {
    const v = (r() - 0.5) * amount;
    g.fillStyle = v > 0 ? `rgba(255,255,255,${v})` : `rgba(0,0,0,${-v})`;
    g.fillRect(r() * w, r() * h, size, size);
  }
};

/** Denim twill: diagonal threads. */
const denim = (g, w, h) => {
  speckle("#3c5a86", 0.18, 7)(g, w, h);
  g.lineWidth = 1.2;
  for (let i = -h; i < w; i += 4) {
    g.strokeStyle = "rgba(220,230,255,0.13)";
    g.beginPath();
    g.moveTo(i, h);
    g.lineTo(i + h, 0);
    g.stroke();
  }
};

/** Hair strands running along v. */
const strands = (base, seed) => (g, w, h) => {
  g.fillStyle = base;
  g.fillRect(0, 0, w, h);
  const r = rng(seed);
  for (let i = 0; i < 500; i++) {
    const x = r() * w;
    g.strokeStyle = r() < 0.5 ? `rgba(255,235,210,${0.05 + r() * 0.08})` : `rgba(0,0,0,${0.1 + r() * 0.15})`;
    g.lineWidth = 0.5 + r();
    g.beginPath();
    g.moveTo(x, 0);
    g.bezierCurveTo(x + (r() - 0.5) * 12, h / 3, x + (r() - 0.5) * 12, (2 * h) / 3, x + (r() - 0.5) * 8, h);
    g.stroke();
  }
};

/** Tabby stripes across the limbs (bands along v). */
const tabby = (g, w, h) => {
  g.fillStyle = "#f4a64e";
  g.fillRect(0, 0, w, h);
  g.fillStyle = "#d9772a";
  for (let k = 0; k < 7; k++) {
    const y0 = (k + 0.3) * (h / 7);
    g.beginPath();
    g.moveTo(0, y0);
    for (let x = 0; x <= w; x += 8) g.lineTo(x, y0 + Math.sin(x / 18 + k) * 4);
    for (let x = w; x >= 0; x -= 8) g.lineTo(x, y0 + 9 + Math.sin(x / 15 + k * 2) * 3 - 6 * Math.abs(Math.sin((x / w) * Math.PI * 2)));
    g.fill();
  }
};

/**
 * An eye painted onto the front of a squashed sphere (three's sphere UV puts +Z at u = 0.25).
 * style: "real" | "cat" | "anime".
 */
function eyeTexture(style) {
  return canvasTexture(256, 128, (g, w, h) => {
    const cx = w / 4;
    const cy = h / 2;
    if (style === "real") {
      g.fillStyle = "#f2ece6";
      g.fillRect(0, 0, w, h);
      const sc = g.createRadialGradient(cx, cy, 10, cx, cy, 70);
      sc.addColorStop(0.6, "rgba(0,0,0,0)");
      sc.addColorStop(1, "rgba(150,90,80,0.35)");
      g.fillStyle = sc;
      g.fillRect(0, 0, w, h);
      const ir = g.createRadialGradient(cx, cy, 3, cx, cy, 17);
      ir.addColorStop(0, "#2e1d10");
      ir.addColorStop(0.45, "#6b4423");
      ir.addColorStop(0.9, "#4a2e17");
      ir.addColorStop(1, "#1d140c");
      g.fillStyle = ir;
      g.beginPath();
      g.ellipse(cx, cy, 15, 30, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#070505";
      g.beginPath();
      g.ellipse(cx, cy, 6, 12, 0, 0, Math.PI * 2);
      g.fill();
    } else if (style === "cat") {
      g.fillStyle = "#ffffff";
      g.fillRect(0, 0, w, h);
      const ir = g.createRadialGradient(cx, cy + 4, 4, cx, cy, 30);
      ir.addColorStop(0, "#d6f27a");
      ir.addColorStop(1, "#58a83a");
      g.fillStyle = ir;
      g.beginPath();
      g.ellipse(cx + 2, cy + 6, 22, 44, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#111";
      g.beginPath();
      g.ellipse(cx + 2, cy + 6, 9, 36, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#fff";
      g.beginPath();
      g.ellipse(cx - 6, cy - 14, 6, 11, 0, 0, Math.PI * 2);
      g.fill();
    } else {
      g.clearRect(0, 0, w, h); // transparent around the eye (alpha-tested away)
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.ellipse(cx, cy + 4, 30, 50, 0, 0, Math.PI * 2);
      g.fill();
      const ir = g.createLinearGradient(0, cy - 40, 0, cy + 50);
      ir.addColorStop(0, "#2a1748");
      ir.addColorStop(0.55, "#6a46b8");
      ir.addColorStop(1, "#c3a4ff");
      g.fillStyle = ir;
      g.beginPath();
      g.ellipse(cx + 1, cy + 8, 23, 44, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#1a0e2c";
      g.beginPath();
      g.ellipse(cx + 1, cy + 4, 10, 22, 0, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = "#ffffff";
      g.beginPath();
      g.ellipse(cx - 8, cy - 14, 7, 12, -0.3, 0, Math.PI * 2);
      g.fill();
      g.beginPath();
      g.ellipse(cx + 10, cy + 26, 4, 5, 0, 0, Math.PI * 2);
      g.fill();
      // Lashes: a thick dark line over the top of the eye.
      g.strokeStyle = "#1c1426";
      g.lineCap = "round";
      g.lineWidth = 9;
      g.beginPath();
      g.ellipse(cx, cy + 6, 33, 52, 0, Math.PI * 1.08, Math.PI * 1.95);
      g.stroke();
    }
  });
}

/** Three-tone ramp for cel shading. */
function toonRamp() {
  const t = new THREE.DataTexture(new Uint8Array([110, 190, 255]), 3, 1, THREE.RedFormat);
  t.minFilter = t.magFilter = THREE.NearestFilter;
  t.needsUpdate = true;
  return t;
}

// ---- the characters -------------------------------------------------------------------------

/** Five fingers and a palm on a hand pointing along sx·X, palm down. */
function addHand(body, mat, sx, side, o = {}) {
  const hb = B[`${side}Hand`];
  const x0 = R[hb][0] * sx; // wrist (positive)
  const y = R[hb][1];
  const k = o.scale ?? 1;
  body.add(mat, blob([sx * (x0 + 0.05 * k), y - 0.003, 0], [0.05 * k, 0.017 * k, 0.043 * k]), hb);
  if (o.mitten) {
    body.add(mat, loft([
      { c: [sx * (x0 + 0.085 * k), y - 0.003, -0.004], w: 0.034 * k, d: 0.011 * k },
      { c: [sx * (x0 + 0.13 * k), y - 0.012, -0.004], w: 0.03 * k, d: 0.009 * k },
    ], { up: [0, 1, 0], seg: 14, n: 2.6 }), hb);
  } else {
    const fingers = [[0.029, 0.08, 0.0088], [0.0095, 0.09, 0.0093], [-0.0095, 0.084, 0.009], [-0.028, 0.066, 0.008]];
    for (const [z, L, r] of fingers) {
      const xs = x0 + 0.085 * k;
      body.add(mat, loft([
        { c: [sx * xs, y, z * k], w: r * k, d: r * 0.9 * k },
        { c: [sx * (xs + L * 0.45 * k), y - 0.003 * k, z * k], w: r * 0.95 * k, d: r * 0.85 * k },
        { c: [sx * (xs + L * 0.8 * k), y - 0.011 * k, z * k], w: r * 0.85 * k, d: r * 0.75 * k },
        { c: [sx * (xs + L * k), y - 0.02 * k, z * k], w: r * 0.75 * k, d: r * 0.65 * k },
      ], { up: [0, 1, 0], seg: 10 }), hb);
    }
  }
  body.add(mat, loft([
    { c: [sx * (x0 + 0.025 * k), y - 0.006, 0.028 * k], w: 0.013 * k, d: 0.012 * k },
    { c: [sx * (x0 + 0.055 * k), y - 0.012, 0.058 * k], w: 0.011 * k, d: 0.01 * k },
    { c: [sx * (x0 + 0.085 * k), y - 0.016, 0.078 * k], w: 0.0095 * k, d: 0.009 * k },
  ], { up: [0, 1, 0], seg: 10 }), hb);
}

/** Shoe on the floor around the foot bones: upper + sole. */
function addShoe(body, upper, sole, sx, side, o = {}) {
  const x = sx * 0.09;
  const k = o.scale ?? 1;
  const bones = [B[`${side}Foot`], B[`${side}ToeBase`]];
  const rings = [
    [-0.07, 0.056, 0.038, 0.042, 0.04],
    [-0.04, 0.056, 0.045, 0.043, 0.046],
    [0.0, 0.053, 0.048, 0.04, 0.042],
    [0.05, 0.046, 0.052, 0.033, 0.033],
    [0.1, 0.039, 0.051, 0.026, 0.024],
    [0.15, 0.034, 0.048, 0.021, 0.02],
    [0.19, 0.031, 0.042, 0.018, 0.016],
  ].map(([z, y, w, d, f]) => ({ c: [x, 0.012 + (y - 0.012) * (o.low ?? 1), z * k], w: w * (o.width ?? 1), d, f: f * (o.low ?? 1) }));
  body.add(upper, loft(rings, { up: [0, 1, 0], n: 2.5, capLen: [0.02, 0.022] }), bones);
  body.add(sole, loft([
    { c: [x, 0.011, -0.07 * k], w: 0.043 * (o.width ?? 1), d: 0.011, f: 0.006 },
    { c: [x, 0.011, 0.05 * k], w: 0.056 * (o.width ?? 1), d: 0.011, f: 0.006 },
    { c: [x, 0.011, 0.19 * k], w: 0.046 * (o.width ?? 1), d: 0.011, f: 0.006 },
  ], { up: [0, 1, 0], n: 3.5, capLen: [0.012, 0.022] }), bones);
}

const TORSO = [B.Hips, B.Spine, B.Spine1, B.Spine2, B.Neck, B.LeftShoulder, B.RightShoulder];
const limb = (side, ...parts) => parts.map((p) => B[side + p]);

/** Pelvis weights: the hips, with the thighs pulling on the lowest part. */
function pelvisWeights(p) {
  const s = smooth(0.94, 0.84, p[1]) * 0.6;
  const l = smooth(-0.07, 0.07, p[0]);
  return [[B.Hips, 1 - s], [B.LeftUpLeg, s * l], [B.RightUpLeg, s * (1 - l)]];
}

function buildHuman() {
  const body = new Body();
  const head = [0, 1.625, 0.008];
  const headR = [0.077, 0.11, 0.097];
  const bump = (q, at, size, amount) => {
    const d = len3(sub3(q, at));
    return 1 + amount * Math.exp(-((d / size) ** 2));
  };
  // Head: an egg narrowing to the jaw, with eye sockets, brow ridge and cheekbones.
  const shape = (q) => {
    let [x, y, z] = q;
    if (y < 0) {
      const k = -y;
      x *= 1 - 0.3 * k * k;
      z *= 1 - 0.08 * k * k;
    }
    if (z < 0) z *= 0.95;
    let s = 1;
    for (const sx of [1, -1]) {
      s *= bump(q, [sx * 0.42, 0.18, 0.88], 0.17, -0.07);
      s *= bump(q, [sx * 0.4, 0.34, 0.88], 0.16, 0.03);
      s *= bump(q, [sx * 0.6, -0.02, 0.76], 0.22, 0.03);
    }
    s *= bump(q, [0, 0.22, 1], 0.14, 0.02);
    return [x * s, y * s, z * s];
  };
  /** A point on the head's surface in the direction (x, y, front), lifted by `out` metres. */
  const onHead = (x, y, out = 0) => {
    const q = norm3([x, y, Math.sqrt(Math.max(0, 1 - x * x - y * y))]);
    const p = shape(q);
    const w = add3(head, [p[0] * headR[0], p[1] * headR[1], p[2] * headR[2]]);
    return add3(w, mul3(norm3(sub3(w, head)), out));
  };
  body.add("skin", blob(head, headR, { ws: 48, hs: 36, deform: shape }), B.Head);
  // Nose: a bridge down to a rounded tip, with small nostril wings.
  body.add("skin", loft([
    { c: onHead(0, 0.16, -0.004), w: 0.0055, d: 0.006, f: 0.005 },
    { c: onHead(0, 0.02, 0.006), w: 0.0068, d: 0.007, f: 0.006 },
    { c: onHead(0, -0.1, 0.014), w: 0.0092, d: 0.009, f: 0.009 },
  ], { up: [0, 0, 1], seg: 14, capLen: [0.004, 0.009] }), B.Head);
  for (const [sx] of SIDES) {
    body.add("skin", blob(onHead(sx * 0.16, -0.14, 0.002), [0.0065, 0.0052, 0.0065]), B.Head);
    const eye = onHead(sx * 0.42, 0.18, -0.008);
    body.add("eye", blob(eye, [0.013, 0.013, 0.013], { ws: 20, hs: 14 }), B.Head);
    body.add("skin", blob(eye, [0.0142, 0.0142, 0.0142], { tl: Math.PI * 0.3, rot: [0.2, 0, 0], ws: 20, hs: 8 }), B.Head);
    body.add("skin", blob(eye, [0.0139, 0.0139, 0.0139], { t0: Math.PI * 0.75, tl: Math.PI * 0.25, rot: [-0.3, 0, 0], ws: 20, hs: 6 }), B.Head);
    body.add("brow", loft([[0.24, 0.31, 0.0035], [0.4, 0.35, 0.0045], [0.58, 0.31, 0.003]]
      .map(([x, y, w]) => ({ c: onHead(sx * x, y, 0.0015), w, d: 0.0015 })), { up: [0, 1, 0], seg: 8, capLen: [0.004, 0.004] }), B.Head);
    body.add("skin", blob([sx * 0.077, 1.625, -0.006], [0.011, 0.03, 0.019], { rot: [0, sx * 0.3, 0], deform: ([x, y, z]) => [x, y, z * (x * sx > 0 ? 1 : 0.6)] }), B.Head);
  }
  body.add("lip", blob(onHead(0, -0.4, -0.003), [0.017, 0.0042, 0.0065], { deform: ([x, y, z]) => [x, y * (1 - 0.5 * x * x) + 0.25 * (1 - Math.abs(x)) * (y > 0 ? 0.6 : 0), z] }), B.Head);
  body.add("lip", blob(onHead(0, -0.5, -0.004), [0.0155, 0.0055, 0.0075], { deform: ([x, y, z]) => [x, y * (1 - 0.5 * x * x), z] }), B.Head);
  // Short hair: a thin cap over the head, tucked inside below the hairline (higher at the temples).
  body.add("hair", blob([0, 1.63, 0.006], [0.0815, 0.115, 0.102], { ws: 72, hs: 60, deform: ([x, y, z]) => {
    const temple = Math.exp(-(((Math.abs(x) - 0.55) / 0.25) ** 2)) * Math.max(0, z) * 0.25;
    const line = z > 0 ? 0.42 + 0.22 * z + temple : Math.max(-0.45, 0.42 + 1.6 * z);
    const s = 0.9 + 0.1 * smooth(line - 0.07, line + 0.01, y) + 0.05 * smooth(0.4, 0.95, y);
    return [x * s, y * s, z * s];
  } }), B.Head);
  // Neck.
  body.add("skin", loft([
    { c: [0, 1.38, -0.006], w: 0.064, d: 0.06, f: 0.057 },
    { c: [0, 1.45, -0.006], w: 0.058, d: 0.057, f: 0.053 },
    { c: [0, 1.52, -0.006], w: 0.055, d: 0.055, f: 0.05 },
    { c: [0, 1.57, -0.006], w: 0.052, d: 0.052, f: 0.048 },
  ], { cap: [false, false] }), [B.Spine2, B.Neck, B.Head]);
  // T-shirt.
  body.add("shirt", loft([
    { c: [0, 0.985, 0], w: 0.155, d: 0.1, f: 0.097 },
    { c: [0, 0.975, 0], w: 0.17, d: 0.113, f: 0.11 },
    { c: [0, 0.99, 0], w: 0.167, d: 0.11, f: 0.108 },
    { c: [0, 1.06, 0], w: 0.156, d: 0.102, f: 0.1 },
    { c: [0, 1.12, 0], w: 0.15, d: 0.1, f: 0.098 },
    { c: [0, 1.19, 0.002], w: 0.158, d: 0.103, f: 0.108 },
    { c: [0, 1.26, 0.005], w: 0.168, d: 0.106, f: 0.118 },
    { c: [0, 1.32, 0.002], w: 0.176, d: 0.104, f: 0.114 },
    { c: [0, 1.37, -0.004], w: 0.178, d: 0.094, f: 0.098 },
    { c: [0, 1.415, -0.01], w: 0.15, d: 0.072, f: 0.068 },
    { c: [0, 1.445, -0.01], w: 0.075, d: 0.064, f: 0.062 },
  ], { n: 2.4, seg: 32, cap: [false, false] }), TORSO);
  // Jeans: pelvis and legs.
  body.add("jeans", loft([
    { c: [0, 0.85, -0.005], w: 0.15, d: 0.095, f: 0.09 },
    { c: [0, 0.89, -0.005], w: 0.168, d: 0.106, f: 0.1 },
    { c: [0, 0.94, -0.003], w: 0.174, d: 0.112, f: 0.106 },
    { c: [0, 0.98, 0], w: 0.166, d: 0.107, f: 0.103 },
    { c: [0, 1.02, 0], w: 0.16, d: 0.103, f: 0.1 },
  ], { n: 2.4, seg: 32, cap: [true, false], capLen: [0.05] }), pelvisWeights);
  for (const [sx, side] of SIDES) {
    body.add("jeans", loft([
      [0.97, 0.086, 0.08, 0.085, 0.085],
      [0.9, 0.091, 0.088, 0.092, 0.088],
      [0.8, 0.093, 0.08, 0.082, 0.082],
      [0.7, 0.092, 0.072, 0.075, 0.074],
      [0.6, 0.091, 0.063, 0.066, 0.066],
      [0.5, 0.09, 0.054, 0.056, 0.058],
      [0.44, 0.09, 0.053, 0.06, 0.054],
      [0.36, 0.09, 0.054, 0.065, 0.052],
      [0.26, 0.09, 0.048, 0.053, 0.047],
      [0.16, 0.09, 0.045, 0.048, 0.046],
      [0.085, 0.09, 0.048, 0.053, 0.053],
      [0.078, 0.09, 0.04, 0.044, 0.044],
    ].map(([y, x, w, d, f]) => ({ c: [sx * x, y, 0], w, d, f })), { seg: 24, cap: [true, false] }), limb(side, "UpLeg", "Leg", "Foot"));
    addShoe(body, "shoe", "sole", sx, side);
    // Arm (skin) with a short sleeve over it.
    body.add("skin", loft([
      [0.19, 0.046, 0.046], [0.23, 0.048, 0.049], [0.3, 0.044, 0.043], [0.38, 0.04, 0.039], [0.45, 0.036, 0.035],
      [0.51, 0.039, 0.036], [0.58, 0.034, 0.031], [0.66, 0.028, 0.024], [0.705, 0.027, 0.021], [0.73, 0.026, 0.02],
    ].map(([x, w, d]) => ({ c: [sx * x, 1.389, 0], w, d })), { up: [0, 1, 0], seg: 20 }), limb(side, "Shoulder", "Arm", "ForeArm", "Hand"));
    body.add("shirt", loft([
      [0.16, 0.06, 0.058], [0.2, 0.06, 0.058], [0.28, 0.057, 0.055], [0.31, 0.056, 0.054], [0.305, 0.046, 0.044],
    ].map(([x, w, d]) => ({ c: [sx * x, 1.39, 0], w, d })), { up: [0, 1, 0], seg: 22, cap: [true, false], capLen: [0.03] }), limb(side, "Arm", "ForeArm"));
    addHand(body, "skin", sx, side);
  }

  const skinTex = canvasTexture(256, 256, speckle("#c88d6c", 0.1, 3), { repeat: [3, 3] });
  const mats = {
    skin: new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: skinTex, roughness: 0.52, sheen: 0.5, sheenRoughness: 0.5, sheenColor: new THREE.Color(0xff8f6e) }),
    lip: new THREE.MeshPhysicalMaterial({ color: 0xa65a50, roughness: 0.38, clearcoat: 0.3 }),
    eye: new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: eyeTexture("real"), roughness: 0.15, clearcoat: 1, clearcoatRoughness: 0.05 }),
    brow: new THREE.MeshStandardMaterial({ color: 0x2b1b12, roughness: 0.9 }),
    hair: new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: canvasTexture(256, 256, strands("#2e1d13", 5), { repeat: [4, 1] }), roughness: 0.48, sheen: 0.6, sheenColor: new THREE.Color(0x8a6a50) }),
    shirt: new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: canvasTexture(128, 128, speckle("#5c7d97", 0.16, 11), { repeat: [6, 6] }), roughness: 0.92, sheen: 1, sheenRoughness: 0.8, sheenColor: new THREE.Color(0xb7cde0) }),
    jeans: new THREE.MeshPhysicalMaterial({ color: 0xffffff, map: canvasTexture(128, 128, denim, { repeat: [8, 8] }), roughness: 0.88, sheen: 0.5, sheenColor: new THREE.Color(0x9fb5d9) }),
    shoe: new THREE.MeshStandardMaterial({ color: 0x2a2b30, roughness: 0.55 }),
    sole: new THREE.MeshStandardMaterial({ color: 0xeeeeea, roughness: 0.8 }),
  };
  if (!skinTex) mats.skin.color.set(0xc88d6c);
  if (!mats.hair.map) mats.hair.color.set(0x2e1d13);
  if (!mats.shirt.map) mats.shirt.color.set(0x5c7d97);
  if (!mats.jeans.map) mats.jeans.color.set(0x3c5a86);
  return { body, mats, outline: 0 };
}

function toonMaterials(colors, maps = {}) {
  const ramp = toonRamp();
  const mats = {};
  for (const [k, c] of Object.entries(colors)) {
    const map = maps[k] ?? null;
    mats[k] = new THREE.MeshToonMaterial({ color: map ? 0xffffff : c, map, gradientMap: ramp });
    mats[k].toneMapped = false;
  }
  return mats;
}

function buildCat() {
  const body = new Body();
  const H = B.Head;
  // Big round head with cheek fluff.
  body.add("fur", blob([0, 1.68, 0.02], [0.17, 0.15, 0.155], { ws: 40, hs: 30, deform: ([x, y, z]) => [x * (y < 0 ? 1 + 0.14 * -y : 1), y, z] }), H);
  for (const [sx] of SIDES) {
    body.add("white", blob([sx * 0.036, 1.62, 0.148], [0.046, 0.036, 0.036]), H);
    body.add("eye", blob([sx * 0.066, 1.7, 0.146], [0.042, 0.052, 0.02], { rot: [0, sx * 0.32, 0], ws: 24, hs: 16 }), H, false);
    // Ears: a fur cone with a pink inside.
    body.add("fur", place(new THREE.ConeGeometry(0.065, 0.11, 18), [sx * 0.1, 1.83, -0.005], [0, 0, -sx * 0.42]), H);
    body.add("pink", place(new THREE.ConeGeometry(0.04, 0.075, 14), [sx * 0.098, 1.825, 0.018], [0, 0, -sx * 0.42]), H, false);
    for (const dy of [-0.012, 0.004, 0.02]) body.add("dark", rod([sx * 0.07, 1.625 + dy, 0.16], [sx * 0.21, 1.63 + dy * 2.2, 0.14], 0.0028), H, false);
  }
  body.add("white", blob([0, 1.594, 0.136], [0.04, 0.026, 0.03]), H);
  body.add("pink", blob([0, 1.648, 0.17], [0.019, 0.012, 0.012]), H, false);
  body.add("dark", blob([0, 1.6, 0.168], [0.014, 0.004, 0.004]), H, false);
  // Chubby body with a white belly, red scarf, blue shorts.
  body.add("fur", loft([
    [0.9, 0.15, 0.11, 0.11], [0.97, 0.166, 0.125, 0.13], [1.06, 0.172, 0.13, 0.142], [1.15, 0.166, 0.12, 0.132],
    [1.24, 0.16, 0.11, 0.116], [1.32, 0.158, 0.1, 0.1], [1.38, 0.15, 0.09, 0.09], [1.43, 0.1, 0.07, 0.07], [1.5, 0.06, 0.05, 0.05],
  ].map(([y, w, d, f]) => ({ c: [0, y, 0], w, d, f })), { seg: 32, cap: [true, false] }), TORSO);
  body.add("white", blob([0, 1.14, 0.065], [0.11, 0.16, 0.085]), [B.Hips, B.Spine, B.Spine1, B.Spine2]);
  body.add("scarf", place(new THREE.TorusGeometry(0.088, 0.032, 12, 32), [0, 1.455, 0], [Math.PI / 2 - 0.15, 0, 0]), [B.Spine2, B.Neck]);
  body.add("scarf", blob([0.045, 1.37, 0.12], [0.03, 0.07, 0.018], { rot: [0.25, 0, 0.2] }), B.Spine2);
  body.add("shorts", loft([
    [0.84, 0.16, 0.12, 0.12], [0.9, 0.178, 0.132, 0.136], [0.97, 0.178, 0.135, 0.14], [1.02, 0.176, 0.135, 0.146], [1.0, 0.16, 0.12, 0.13],
  ].map(([y, w, d, f]) => ({ c: [0, y, 0], w, d, f })), { seg: 32, cap: [true, false], capLen: [0.05] }), pelvisWeights);
  // Tail (follows the hips).
  const tail = [[0, 0.96, -0.12], [0, 0.9, -0.24], [0, 0.94, -0.36], [0, 1.08, -0.43], [0, 1.23, -0.42], [0, 1.32, -0.37]];
  body.add("fur", loft(tail.map((c, i) => ({ c, w: 0.042 - i * 0.002 })), { up: [1, 0, 0], seg: 14, cap: [true, false] }), B.Hips);
  body.add("white", blob([0, 1.35, -0.355], [0.034, 0.05, 0.034], { rot: [-0.5, 0, 0] }), B.Hips);
  for (const [sx, side] of SIDES) {
    body.add("fur", loft([[0.14, 0.062], [0.3, 0.054], [0.45, 0.047], [0.6, 0.046], [0.7, 0.044]].map(([x, w]) => ({ c: [sx * x, 1.389, 0], w })),
      { up: [0, 1, 0], seg: 18 }), limb(side, "Shoulder", "Arm", "ForeArm", "Hand"));
    const hb = B[`${side}Hand`];
    body.add("white", blob([sx * 0.765, 1.388, 0], [0.065, 0.046, 0.058]), hb);
    for (const z of [-0.03, 0, 0.03]) body.add("white", blob([sx * 0.822, 1.385, z], [0.022, 0.024, 0.02]), hb);
    body.add("white", blob([sx * 0.75, 1.39, 0.055], [0.022, 0.022, 0.025]), hb);
    body.add("fur", loft([[0.93, 0.078], [0.75, 0.068], [0.5, 0.058], [0.3, 0.054], [0.1, 0.05]].map(([y, w]) => ({ c: [sx * 0.09, y, 0], w })),
      { seg: 18 }), limb(side, "UpLeg", "Leg", "Foot"));
    body.add("shorts", loft([[0.96, 0.094], [0.86, 0.097], [0.76, 0.094], [0.765, 0.072]].map(([y, w]) => ({ c: [sx * 0.092, y, 0], w })),
      { seg: 20, cap: [true, false] }), limb(side, "UpLeg", "Leg"));
    body.add("white", blob([sx * 0.09, 0.045, 0.055], [0.062, 0.046, 0.105]), limb(side, "Foot", "ToeBase"));
  }
  const mats = toonMaterials(
    { fur: 0xf4a64e, white: 0xfff4e6, pink: 0xf59ab0, dark: 0x3a2a2a, eye: 0xffffff, shorts: 0x3d6fd1, scarf: 0xe0453a },
    { fur: canvasTexture(256, 256, tabby), eye: eyeTexture("cat") });
  return { body, mats, outline: 0.006, outlineColor: 0x3a2214 };
}

function buildAnime() {
  const body = new Body();
  const H = B.Head;
  const headC = [0, 1.645, 0.012];
  // Face: big cranium, small pointed chin.
  body.add("skin", blob(headC, [0.095, 0.118, 0.103], { ws: 44, hs: 34, deform: ([x, y, z]) => {
    if (y < 0) {
      const k = -y;
      x *= 1 - 0.45 * k ** 1.6;
      z *= 1 - 0.1 * k;
    }
    if (z > 0.6) z = 0.6 + (z - 0.6) * 0.85;
    return [x, y, z];
  } }), H);
  for (const [sx, side] of SIDES) {
    body.add("eye", blob([sx * 0.04, 1.628, 0.087], [0.027, 0.035, 0.013], { rot: [0, sx * 0.25, 0], ws: 24, hs: 16 }), H, false);
    body.add("brow", blob([sx * 0.042, 1.673, 0.096], [0.019, 0.0032, 0.005], { rot: [0, sx * 0.2, sx * 0.1] }), H, false);
    // Side locks framing the face, swinging with the chest lower down.
    body.add("hair", loft([[1.68, 0.093, 0.01, 0.026], [1.6, 0.104, 0.03, 0.028], [1.5, 0.106, 0.04, 0.024], [1.42, 0.1, 0.05, 0.012]]
      .map(([y, x, z, w]) => ({ c: [sx * x, y, z], w, d: 0.01 })), { up: [sx, 0, 0], seg: 12, capLen: [0.01, 0.03] }), blendY(H, B.Spine2, 1.4, 1.55));
    // Long sleeve, cuff, hand.
    body.add("blouse", loft([[0.13, 0.054], [0.3, 0.042], [0.45, 0.035], [0.6, 0.033], [0.665, 0.032]]
      .map(([x, w]) => ({ c: [sx * x, 1.389, 0], w })), { up: [0, 1, 0], seg: 18, cap: [true, false] }), limb(side, "Shoulder", "Arm", "ForeArm", "Hand"));
    body.add("navy", loft([[0.655, 0.036], [0.7, 0.035], [0.695, 0.028]].map(([x, w]) => ({ c: [sx * x, 1.389, 0], w })),
      { up: [0, 1, 0], seg: 18, cap: [false, false] }), limb(side, "ForeArm", "Hand"));
    body.add("skin", loft([[0.68, 0.024, 0.019], [0.73, 0.022, 0.016]].map(([x, w, d]) => ({ c: [sx * x, 1.389, 0], w, d })), { up: [0, 1, 0], seg: 14 }), limb(side, "ForeArm", "Hand"));
    addHand(body, "skin", sx, side, { scale: 0.85, mitten: true });
    // Legs, knee socks, shoes.
    const leg = [[0.97, 0.084, 0.074], [0.85, 0.084, 0.076], [0.7, 0.087, 0.065], [0.58, 0.088, 0.054], [0.5, 0.088, 0.046],
      [0.42, 0.088, 0.05], [0.32, 0.088, 0.044], [0.2, 0.088, 0.036], [0.1, 0.088, 0.034]];
    body.add("skin", loft(leg.map(([y, x, w]) => ({ c: [sx * x, y, 0], w, d: w * 1.04 })), { seg: 20 }), limb(side, "UpLeg", "Leg", "Foot"));
    body.add("socks", loft([...leg.slice(4).map(([y, x, w]) => ({ c: [sx * x, y, 0], w: w + 0.004, d: w * 1.04 + 0.004 })),
      { c: [sx * 0.088, 0.06, 0], w: 0.04, d: 0.045 }],
    { seg: 20, cap: [false, true] }), limb(side, "UpLeg", "Leg", "Foot"));
    addShoe(body, "shoe", "sole", sx, side, { scale: 0.88, low: 0.8, width: 0.88 });
  }
  body.add("nose", blob([0, 1.61, 0.107], [0.005, 0.006, 0.005]), H, false);
  body.add("mouth", blob([0, 1.583, 0.098], [0.011, 0.0028, 0.003]), H, false);
  // Hair: cap, bangs, long back curtain.
  body.add("hair", blob([0, 1.652, 0.006], [0.103, 0.128, 0.113], { ws: 44, hs: 34, deform: ([x, y, z]) => {
    const line = z > 0.3 ? 0.42 : z > -0.2 ? -0.05 : -0.6;
    const s = y > line ? 1 : 0.86;
    return [x * s, y * s * (y > 0.6 ? 1.04 : 1), z * s];
  } }), H);
  for (let i = 0; i < 9; i++) {
    const a = -1.0 + (i * 2.0) / 8;
    const out = [Math.sin(a), 0, Math.cos(a)];
    const at = (r, y) => [Math.sin(a) * r, y, headC[2] + Math.cos(a) * r];
    const len = 1 - 0.25 * Math.abs(a);
    body.add("hair", loft([
      { c: at(0.092, 1.718), w: 0.03 },
      { c: at(0.114, 1.685), w: 0.028 },
      { c: at(0.111, 1.715 - 0.05 * len), w: 0.018 },
    ].map((r) => ({ ...r, d: 0.008 })), { up: out, seg: 10, capLen: [0.01, 0.022 * len] }), H);
  }
  body.add("hair", loft([
    [1.74, -0.06, 0.07], [1.62, -0.118, 0.115], [1.48, -0.135, 0.13], [1.3, -0.135, 0.135], [1.14, -0.125, 0.12], [1.06, -0.115, 0.09],
  ].map(([y, z, w]) => ({ c: [0, y, z], w, d: 0.022, f: 0.03 })), { up: [0, 0, -1], seg: 24, n: 2.5, capLen: [0.02, 0.05] }), blendY(H, B.Spine2, 1.36, 1.52));
  // Blouse with a red ribbon.
  body.add("blouse", loft([
    [0.98, 0.138, 0.094, 0.094], [1.05, 0.128, 0.09, 0.09], [1.12, 0.12, 0.087, 0.088], [1.2, 0.132, 0.09, 0.108], [1.27, 0.142, 0.093, 0.112],
    [1.33, 0.148, 0.09, 0.094], [1.38, 0.146, 0.08, 0.082], [1.42, 0.12, 0.062, 0.062], [1.45, 0.06, 0.048, 0.048],
  ].map(([y, w, d, f]) => ({ c: [0, y, 0], w, d, f })), { seg: 32, cap: [true, false] }), TORSO);
  body.add("skin", loft([[1.4, 0.04], [1.5, 0.036], [1.57, 0.036]].map(([y, w]) => ({ c: [0, y, -0.005], w })), { cap: [false, false] }), [B.Spine2, B.Neck, B.Head]);
  body.add("navy", place(new THREE.TorusGeometry(0.052, 0.009, 8, 28), [0, 1.44, 0.004], [Math.PI / 2 - 0.25, 0, 0]), [B.Spine2, B.Neck]);
  const S2 = B.Spine2;
  for (const [sx] of SIDES) {
    body.add("ribbon", blob([sx * 0.03, 1.365, 0.094], [0.032, 0.02, 0.011], { rot: [0, 0, sx * 0.25] }), S2);
    body.add("ribbon", blob([sx * 0.016, 1.315, 0.098], [0.011, 0.04, 0.006], { rot: [0.1, 0, sx * 0.25] }), S2);
  }
  body.add("ribbon", blob([0, 1.365, 0.1], [0.012, 0.012, 0.01]), S2);
  // Pleated skirt: follows the hips at the waist and partly the thighs at the hem.
  const pleats = (amp) => (a) => 1 + amp * Math.abs(Math.sin(a * 8));
  body.add("navy", loft([
    [1.06, 0.136, 0.095, 0], [1.0, 0.152, 0.106, 0.02], [0.9, 0.198, 0.15, 0.035], [0.8, 0.24, 0.188, 0.04], [0.74, 0.256, 0.2, 0.04], [0.745, 0.22, 0.17, 0.03],
  ].map(([y, w, d, amp]) => ({ c: [0, y, 0], w, d, wave: pleats(amp) })), { seg: 64, cap: [false, false] }), (p) => {
    const s = smooth(1.0, 0.74, p[1]) * 0.45;
    const l = smooth(-0.06, 0.06, p[0]);
    return [[B.Hips, 1 - s], [B.LeftUpLeg, s * l], [B.RightUpLeg, s * (1 - l)]];
  });
  const mats = toonMaterials(
    { skin: 0xffe3d3, hair: 0x9a86d8, blouse: 0xf7f7fb, navy: 0x2b3a67, ribbon: 0xd9344a, socks: 0x26242e, shoe: 0x5a3626, sole: 0x2a1c16,
      eye: 0xffffff, brow: 0x5d4a99, nose: 0xf0b8a6, mouth: 0xa0404a },
    { eye: eyeTexture("anime") });
  mats.eye.alphaTest = 0.5;
  return { body, mats, outline: 0.0042, outlineColor: 0x2a2238 };
}

const BUILDERS = { human: buildHuman, cat: buildCat, anime: buildAnime };

/**
 * Build a character's meshes: [{ geometry, material }] in rest pose, with skinIndex/skinWeight
 * attributes for the rig. Materials are three.js materials (an array, one per geometry group).
 */
export function buildAvatar(key) {
  const make = BUILDERS[key];
  if (!make) throw new Error(`unknown avatar ${key}`);
  const { body, mats, outline, outlineColor } = make();
  const keys = Object.keys(mats);
  const { geometry, outline: outlineGeo } = body.build(keys, outline);
  const meshes = [{ geometry, material: keys.map((k) => mats[k]) }];
  if (outlineGeo) {
    const m = new THREE.MeshBasicMaterial({ color: outlineColor, side: THREE.BackSide });
    m.toneMapped = false;
    meshes.push({ geometry: outlineGeo, material: m });
  }
  return meshes;
}
