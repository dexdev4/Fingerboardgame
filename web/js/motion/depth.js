// Depth from the picture: rebuilds each frame's 3D landmarks from the 2D image landmarks (which
// the detector places precisely) and works out how far each joint is toward or away from the
// camera, instead of taking the detector's 3D guess (its depth is the least reliable part).
//
//  1. Scale and distance: the person's size in the picture versus their size in metres (the
//     detector's world landmarks) gives the camera distance at each moment, smoothed over time.
//  2. Sideways and vertical positions come from the image, back-projected through a phone-like
//     perspective camera (~66° across the long side), so a hand reaching toward the lens isn't
//     mistaken for a longer arm.
//  3. Bone lengths are measured once per clip (a body doesn't change size): the longest each
//     bone looks in the picture, both sides together. The detector's 3D length only stands in
//     for a bone that never lies across the picture.
//  4. Depth, out from the hips: a bone that looks shorter than it is must point toward or away
//     from the camera, by sqrt(L² − l²) (foreshortening). Which way, and by how much, is a small
//     least-squares search that also weighs the detector's depth (joint by joint) and the
//     previous frame. How much the detector's depth is trusted is measured per clip, from how
//     well it agrees with foreshortening where a limb clearly points at or away from the camera.
//     Both bones of a leg are searched together with an anatomical rule: knees bend forward,
//     never backward relative to the pelvis ("is the knee in front of or behind the leg").
//  5. A limb that looks straight in the picture and as long as its two bones together can't be
//     bent, so it's straightened (the detector likes to invent 20–35° bends in depth).
//  6. Landmarks the detector isn't sure of (hidden or outside the picture) keep its 3D guess.
//
// Measured against the real detector on rendered people with a known answer in
// tools/accuracy_bench.mjs; tests/unit/depth.test.js covers each step.
//
// Input/output are rig coordinates (metres, Y up, +Z toward the camera, origin between the hips).

import { cross, dot, length, normalize, sub } from "./math.js";
import { predictTrack } from "./filters.js";

const L_SH = 11, R_SH = 12, L_EL = 13, R_EL = 14, L_WR = 15, R_WR = 16;
const L_HIP = 23, R_HIP = 24, L_KN = 25, R_KN = 26, L_AN = 27, R_AN = 28;
const COUNT = 33;
const FACE = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
const HAND = { [L_WR]: [17, 19, 21], [R_WR]: [18, 20, 22] };
const FOOT = { [L_AN]: [29, 31], [R_AN]: [30, 32] };
const BODY = Array.from({ length: COUNT - 11 }, (_, i) => i + 11);

/** Camera field of view across the long side of the picture (a phone's main camera). */
export const CAMERA_FOV = 66;
/** Focal length in picture-height units for a picture of this aspect (width / height). */
export const focalLength = (aspect) => Math.max(aspect, 1) / 2 / Math.tan((CAMERA_FOV / 2) * Math.PI / 180);

/** Noise model (metres): bone length vs its foreshortening, the detector's depth, frame-to-frame change. */
export const DEPTH_TUNE = { sigmaLength: 0.1, sigmaHips: 0.1, sigmaDetector: 0.05, minDetector: 0.03, maxDetector: 0.25, foreshortened: 0.85, sigmaStep: 0.25, kneeRule: 400, imageXY: true, minLength: 1, seenFull: 0.92, fullFloor: 0.95, straighten: true };

const fromMP = (p) => [p[0], -p[1], -p[2]];
const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};
const percentile = (xs, p) => {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  return s.length ? s[Math.min(s.length - 1, Math.floor(s.length * p))] : NaN;
};
const median = (xs) => percentile(xs, 0.5);
const len2 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const mid = (a, b) => a.map((v, i) => (v + b[i]) / 2);
const sub2 = (a, b) => [a[0] - b[0], a[1] - b[1]];

/**
 * Cost of a depth offset dz for one bone: its 3D length should be L (given the 2D length l), it
 * should agree with the detector's depth dzM, and it shouldn't jump from the previous frame.
 */
function boneCost(dz, l, L, dzM, sL, sM, prev, sT) {
  const e = L === Infinity ? 0 : (Math.sqrt(dz * dz + l * l) - L) / sL;
  const m = (dz - dzM) / sM;
  const t = prev === null ? 0 : (dz - prev) / sT;
  return e * e + m * m + t * t;
}

/** Best dz for one bone: coarse search over ±1.2 L, then a parabolic refinement. */
function fuseBone(l, L, dzM, sL, sM, prev, sT) {
  const lim = 1.2 * Math.max(L, l, Math.abs(dzM));
  const N = 48;
  const step = (2 * lim) / N;
  let best = 0, bestC = Infinity;
  for (let i = 0; i <= N; i++) {
    const dz = -lim + i * step;
    const c = boneCost(dz, l, L, dzM, sL, sM, prev, sT);
    if (c < bestC) [best, bestC] = [dz, c];
  }
  return refine((dz) => boneCost(dz, l, L, dzM, sL, sM, prev, sT), best, step);
}

function refine(f, x, step) {
  for (let k = 0; k < 3; k++) {
    const a = f(x - step), b = f(x), c = f(x + step);
    const den = a - 2 * b + c;
    if (den > 1e-12) {
      const off = (0.5 * (a - c)) / den;
      if (Math.abs(off) <= 1) x += off * step;
    }
    step /= 4;
  }
  return x;
}

/**
 * @param {Array} frames  [{ world, image, vis }] as the detector gives them (world null = nobody)
 * @param {number} aspect picture width / height
 * @param {object} opts   { fps, conf(frame, k) → 0..1, tune }
 * @returns {Array<Array<number[]|null>>} tracks[k][f] in rig coordinates (null where nobody was detected)
 */
export function liftDepth(frames, aspect, opts = {}) {
  const T = { ...DEPTH_TUNE, ...(opts.tune || {}) };
  const fps = opts.fps || 30;
  const n = frames.length;
  const confOf = opts.conf || ((fr, k) => (fr.vis ? fr.vis[k] : 1));
  const focal = focalLength(aspect);
  const cx = aspect / 2, cy = 0.5;
  const tracks = Array.from({ length: COUNT }, () => new Array(n).fill(null));

  // Per frame: the detector's 3D points (rig axes) and the 2D points (picture-height units, y up).
  const M = frames.map((fr) => (fr.world ? fr.world.map(fromMP) : null));
  const U = frames.map((fr) => (fr.world && fr.image ? fr.image.map((p) => [p[0] * aspect, p[1]]) : null));
  const C = frames.map((fr) => (fr.world ? Array.from({ length: COUNT }, (_, k) => confOf(fr, k)) : null));

  // 1. Scale (picture units per metre) from the spread of the body's points, smoothed in log space.
  const logS = frames.map((fr, f) => {
    if (!U[f]) return null;
    const ks = BODY.filter((k) => C[f][k] >= 0.5);
    if (ks.length < 6) return null;
    const mu = [0, 1].map((i) => ks.reduce((s, k) => s + U[f][k][i], 0) / ks.length);
    const mm = [0, 1].map((i) => ks.reduce((s, k) => s + M[f][k][i], 0) / ks.length);
    let su = 0, sm = 0;
    for (const k of ks) {
      su += (U[f][k][0] - mu[0]) ** 2 + (U[f][k][1] - mu[1]) ** 2;
      sm += (M[f][k][0] - mm[0]) ** 2 + (M[f][k][1] - mm[1]) ** 2;
    }
    return sm > 1e-9 && su > 1e-12 ? [0.5 * Math.log(su / sm), 0, 0] : null;
  });
  if (!logS.some(Boolean)) {
    for (let f = 0; f < n; f++) if (M[f]) for (let k = 0; k < COUNT; k++) tracks[k][f] = M[f][k];
    return tracks;
  }
  const scale = predictTrack(logS, fps, 0.8, { sigma: 0.03 }).track.map((t) => Math.exp(t[0]));
  const dist = scale.map((s) => focal / s);

  /** Back-project landmark k of frame f at depth z (relative to the hips) → [x, y] in metres. */
  const hipImg = U.map((u) => (u ? mid(u[L_HIP], u[R_HIP]) : null));
  const backProject = (f, k, z) => {
    const D = dist[f];
    const u = U[f][k], h = hipImg[f];
    const Zc = Math.max(0.3 * D, D - z);
    return [((u[0] - cx) * Zc - (h[0] - cx) * D) / focal, -((u[1] - cy) * Zc - (h[1] - cy) * D) / focal];
  };

  /**
   * All landmarks of frame f at depths z → [x, y] in metres: back-projected from the picture,
   * aligned to the detector's points (by the confident ones, so a hidden hip can't shift the
   * rest), and for unsure landmarks the detector's own guess.
   */
  const positions = (f, z) => {
    const img = z.map((zk, k) => backProject(f, k, zk));
    let ox = 0, oy = 0, w = 0;
    for (const k of BODY) {
      const c = C[f][k];
      if (c < 0.5) continue;
      ox += c * (img[k][0] - M[f][k][0]);
      oy += c * (img[k][1] - M[f][k][1]);
      w += c;
    }
    if (w > 0) [ox, oy] = [ox / w, oy / w];
    return img.map((p, k) => {
      const t = T.imageXY && w > 0 ? smoothstep(0.3, 0.8, C[f][k]) : 0;
      return [(p[0] - ox) * t + M[f][k][0] * (1 - t), (p[1] - oy) * t + M[f][k][1] * (1 - t)];
    });
  };

  // 3. Bone lengths, measured over the clip.
  const SEGS = {
    hips: [L_HIP, R_HIP], shoulders: [L_SH, R_SH],
    upperArm: [[L_SH, L_EL], [R_SH, R_EL]], forearm: [[L_EL, L_WR], [R_EL, R_WR]],
    thigh: [[L_HIP, L_KN], [R_HIP, R_KN]], shin: [[L_KN, L_AN], [R_KN, R_AN]],
  };
  const lengths = {};
  const measure = (pairs, xyOf) => {
    const l2 = [], l3 = [];
    for (let f = 0; f < n; f++) {
      if (!U[f]) continue;
      for (const [a, b] of pairs) {
        if (Math.min(C[f][a], C[f][b]) < 0.6) continue;
        l2.push(len2(xyOf(f, a), xyOf(f, b)));
        l3.push(length(sub(M[f][a], M[f][b])));
      }
    }
    return boneLength(l2, l3, () => {
      const all = [];
      for (let f = 0; f < n; f++) if (M[f]) for (const [a, b] of pairs) all.push(length(sub(M[f][a], M[f][b])));
      return all;
    });
  };
  // The longest it looks in the picture (the detector's 3D lengths are inflated by its depth
  // errors). Only a bone that never comes close to the detector's length in the picture (always
  // pointing toward or away from the camera) takes the detector's length; one never seen
  // clearly takes it from every frame.
  const boneLength = (l2, l3, fallback) => {
    const p2 = percentile(l2, 0.95);
    let m3 = median(l3);
    if (!Number.isFinite(m3)) m3 = median(fallback());
    if (!Number.isFinite(m3)) return p2 > 1e-3 ? p2 : NaN;
    const L = Number.isFinite(p2) && p2 >= T.seenFull * m3 ? p2 : Math.max(Number.isFinite(p2) ? p2 : 0, T.minLength * m3);
    return L > 1e-3 ? L : NaN;
  };
  // (Measured as if every joint were at the hips' depth: a bone looks longest when it lies across
  // the picture, and then it is; the detector's depth would only add its own errors here.)
  const P0 = frames.map((_, f) => (U[f] ? positions(f, M[f].map(() => 0)) : null));
  const xy0 = (f, k) => P0[f][k];
  const shC0 = (f) => sub2(mid(xy0(f, L_SH), xy0(f, R_SH)), mid(xy0(f, L_HIP), xy0(f, R_HIP)));
  for (const key of ["upperArm", "forearm", "thigh", "shin"]) lengths[key] = measure(SEGS[key], xy0);
  lengths.hips = measure([SEGS.hips], xy0);
  lengths.shoulders = measure([SEGS.shoulders], xy0);
  {
    const torso3 = (f) => length(sub(mid(M[f][L_SH], M[f][R_SH]), mid(M[f][L_HIP], M[f][R_HIP])));
    const l2 = [], l3 = [];
    for (let f = 0; f < n; f++) {
      if (!U[f] || Math.min(C[f][L_SH], C[f][R_SH], C[f][L_HIP], C[f][R_HIP]) < 0.6) continue;
      l2.push(Math.hypot(...shC0(f)));
      l3.push(torso3(f));
    }
    lengths.torso = boneLength(l2, l3, () => frames.map((_, f) => (M[f] ? torso3(f) : NaN)));
  }

  // The longest each whole limb looks (shoulder→wrist, hip→ankle): with the bone lengths, this
  // tells when a limb that looks straight is also at full stretch (see the straightening below).
  // Never much less than its bones (a pose that never straightens isn't "full" when bent).
  const limbFull = {};
  for (const [key, ends, bones] of [["arms", [[L_SH, L_WR], [R_SH, R_WR]], ["upperArm", "forearm"]], ["legs", [[L_HIP, L_AN], [R_HIP, R_AN]], ["thigh", "shin"]]]) {
    const ext = [];
    for (let f = 0; f < n; f++) {
      if (!U[f]) continue;
      for (const [a, b] of ends) if (Math.min(C[f][a], C[f][b]) >= 0.6) ext.push(len2(xy0(f, a), xy0(f, b)));
    }
    const sum = lengths[bones[0]] + lengths[bones[1]];
    limbFull[key] = Math.min(sum, Math.max(percentile(ext, 0.95) || 0, T.fullFloor * sum));
  }

  // How good is the detector's depth in this clip? Where a limb is clearly foreshortened, its
  // length gives the depth's size reliably; the detector's disagreement with that (robust spread)
  // sets how much its depth is trusted for the arms and for the legs. Clean, well-lit footage
  // gets a trusted detector; flattened depth leans on foreshortening.
  const detectorSigma = {};
  const PM = frames.map((_, f) => (U[f] ? positions(f, M[f].map((p) => p[2])) : null)); // perspective from the detector's depth
  for (const [group, keys] of [["arms", ["upperArm", "forearm"]], ["legs", ["thigh", "shin"]]]) {
    const res = [];
    for (const key of keys) {
      const L = lengths[key];
      if (!Number.isFinite(L)) continue;
      for (let f = 0; f < n; f++) {
        if (!U[f]) continue;
        for (const [a, b] of SEGS[key]) {
          if (Math.min(C[f][a], C[f][b]) < 0.6) continue;
          const l = len2(PM[f][a], PM[f][b]);
          if (l > T.foreshortened * L) continue;
          res.push(Math.abs(Math.abs(M[f][b][2] - M[f][a][2]) - Math.sqrt(L * L - l * l)));
        }
      }
    }
    detectorSigma[group] = res.length >= 10
      ? Math.min(T.maxDetector, Math.max(T.minDetector, 1.4826 * median(res)))
      : T.sigmaDetector;
  }

  // 4–6. Depth per frame, out from the hips (two passes: the first sets up the perspective).
  const sT = T.sigmaStep * (30 / fps);
  const prev = {};
  for (let f = 0; f < n; f++) {
    if (!M[f]) continue;
    if (!U[f]) {
      for (let k = 0; k < COUNT; k++) tracks[k][f] = M[f][k];
      continue;
    }
    const m = M[f], c = C[f];
    let z = m.map((p) => p[2]);
    let XY = null;
    const straight = [];
    for (let pass = 0; pass < 2; pass++) {
      XY = positions(f, z);
      const nz = z.slice();
      const conf2 = (a, b) => Math.min(c[a], c[b]);
      const sig = (a, b, base) => base / Math.sqrt(Math.max(0.05, conf2(a, b)));
      const sigM = (a, b, base = T.sigmaDetector) => base / Math.sqrt(Math.max(0.3, conf2(a, b)));
      const pv = (key) => prev[key] ?? null;
      // Hips: the hip line's depth (how far the pelvis is turned), centred between the hips.
      const fusePair = (a, b, L, base, centre, key) => {
        const l = len2(XY[a], XY[b]);
        const dzM = m[a][2] - m[b][2];
        const dz = Number.isFinite(L) ? fuseBone(l, L, dzM, sig(a, b, base), sigM(a, b), pv(key), sT) : dzM;
        nz[a] = centre + dz / 2;
        nz[b] = centre - dz / 2;
        return dz;
      };
      const out = {};
      out.hips = fusePair(L_HIP, R_HIP, lengths.hips, T.sigmaHips, 0, "hips");
      // Torso: hips → mid-shoulders (how far the body leans toward or away from the camera).
      const hipXY = mid(XY[L_HIP], XY[R_HIP]);
      const shXY = sub2(mid(XY[L_SH], XY[R_SH]), hipXY);
      const shM = mid(m[L_SH], m[R_SH]);
      const cT = Math.min(c[L_SH], c[R_SH], c[L_HIP], c[R_HIP]);
      const zSh = Number.isFinite(lengths.torso)
        ? fuseBone(Math.hypot(...shXY), lengths.torso, shM[2], T.sigmaHips / Math.sqrt(Math.max(0.05, cT)), T.sigmaDetector / Math.sqrt(Math.max(0.3, cT)), pv("torso"), sT)
        : shM[2];
      out.torso = zSh;
      out.shoulders = fusePair(L_SH, R_SH, lengths.shoulders, T.sigmaLength, zSh, "shoulders");
      // Pelvis forward axis (for the knee rule), from the hip line and the torso.
      const hipLine = [XY[L_HIP][0] - XY[R_HIP][0], XY[L_HIP][1] - XY[R_HIP][1], nz[L_HIP] - nz[R_HIP]];
      const up = [shXY[0], shXY[1], zSh];
      const fwd = normalize(cross(hipLine, up));
      // Limbs: both bones searched together.
      const limb = (a, b, e, L1, L2, rule, key, detSigma, full0) => {
        const l1 = len2(XY[a], XY[b]), l2 = len2(XY[b], XY[e]);
        const d1M = m[b][2] - m[a][2], d2M = m[e][2] - m[b][2];
        if (!Number.isFinite(L1) || !Number.isFinite(L2)) {
          nz[b] = nz[a] + d1M;
          nz[e] = nz[b] + d2M;
          return [d1M, d2M];
        }
        const s1 = sig(a, b, T.sigmaLength), s2 = sig(b, e, T.sigmaLength);
        const m1 = sigM(a, b, detSigma), m2 = sigM(b, e, detSigma);
        const p = pv(key) || [null, null];
        const A = [XY[a][0], XY[a][1], nz[a]];
        const cost = (d1, d2) => {
          // The detector's error is per joint, so its depth is compared joint by joint (the middle
          // and end joints relative to the limb's root), not bone by bone.
          let v = boneCost(d1, l1, L1, d1M, s1, m1, p[0], sT) + boneCost(d1 + d2, Math.hypot(XY[e][0] - XY[a][0], XY[e][1] - XY[a][1]), Infinity, d1M + d2M, 1, m2, p[1] === null ? null : p[0] + p[1], sT);
          const e2 = (Math.sqrt(d2 * d2 + l2 * l2) - L2) / s2;
          v += e2 * e2;
          if (rule) {
            // Knees bend forward: penalise a knee that sticks out behind the hip–ankle line.
            const K = [XY[b][0], XY[b][1], nz[a] + d1];
            const E = [XY[e][0], XY[e][1], nz[a] + d1 + d2];
            const ax = sub(E, A);
            const ak = sub(K, A);
            const t = dot(ak, ax) / Math.max(1e-9, dot(ax, ax));
            const off = [ak[0] - ax[0] * t, ak[1] - ax[1] * t, ak[2] - ax[2] * t];
            const o = length(off);
            const bentness = smoothstep(0.03, 0.08, o); // metres off the straight line
            if (bentness > 0) {
              const back = -dot(off, fwd) / o - 0.3;
              if (back > 0) v += T.kneeRule * bentness * back * back * conf2(b, e);
            }
          }
          return v;
        };
        const lim1 = 1.2 * Math.max(L1, l1), lim2 = 1.2 * Math.max(L2, l2);
        const N = pass === 0 ? 16 : 28; // the first pass only sets up the perspective
        let b1 = 0, b2 = 0, bc = Infinity;
        for (let i = 0; i <= N; i++) {
          const d1 = -lim1 + (2 * lim1 * i) / N;
          for (let j = 0; j <= N; j++) {
            const d2 = -lim2 + (2 * lim2 * j) / N;
            const v = cost(d1, d2);
            if (v < bc) [b1, b2, bc] = [d1, d2, v];
          }
        }
        for (let it = 0; it < 2; it++) {
          b1 = refine((d) => cost(d, b2), b1, (2 * lim1) / N);
          b2 = refine((d) => cost(b1, d), b2, (2 * lim2) / N);
        }
        // A limb that looks straight in the picture and as long as its two bones together can't
        // be bent: put the middle joint on the line (the detector likes to invent 20–35° bends
        // toward or away from the camera on straight arms and legs).
        if (T.straighten) {
          const ext = len2(XY[a], XY[e]);
          const collinear = ext / Math.max(1e-9, l1 + l2);
          const full = ext / (full0 || L1 + L2);
          // A clearly bent limb in the fused 3D (60°+) is a real bend, seen end-on.
          const u1 = [XY[b][0] - XY[a][0], XY[b][1] - XY[a][1], b1];
          const u2 = [XY[e][0] - XY[b][0], XY[e][1] - XY[b][1], b2];
          const bend3D = Math.acos(Math.max(-1, Math.min(1, dot(u1, u2) / Math.max(1e-9, length(u1) * length(u2)))));
          const w = smoothstep(0.965, 0.995, collinear) * smoothstep(0.9, 0.97, full) * (1 - smoothstep(0.7, 1.05, bend3D));
          if (w > 0) {
            if (pass === 1) straight.push([a, b, e, w]); // the middle joint also goes onto the line across the picture
            const t = l1 / Math.max(1e-9, l1 + l2);
            const total = b1 + b2; // the end joint keeps its depth
            b1 += (total * t - b1) * w;
            b2 = total - b1;
          }
        }
        nz[b] = nz[a] + b1;
        nz[e] = nz[b] + b2;
        return [b1, b2];
      };
      out.lArm = limb(L_SH, L_EL, L_WR, lengths.upperArm, lengths.forearm, false, "lArm", detectorSigma.arms, limbFull.arms);
      out.rArm = limb(R_SH, R_EL, R_WR, lengths.upperArm, lengths.forearm, false, "rArm", detectorSigma.arms, limbFull.arms);
      out.lLeg = limb(L_HIP, L_KN, L_AN, lengths.thigh, lengths.shin, true, "lLeg", detectorSigma.legs, limbFull.legs);
      out.rLeg = limb(R_HIP, R_KN, R_AN, lengths.thigh, lengths.shin, true, "rLeg", detectorSigma.legs, limbFull.legs);
      // Small parts keep the detector's depth relative to the joint they hang from.
      for (const k of FACE) nz[k] = zSh + (m[k][2] - shM[2]);
      for (const [w, ks] of Object.entries(HAND)) for (const k of ks) nz[k] = nz[w] + (m[k][2] - m[w][2]);
      for (const [a, ks] of Object.entries(FOOT)) for (const k of ks) nz[k] = nz[a] + (m[k][2] - m[a][2]);
      z = nz;
      if (pass === 1) Object.assign(prev, out);
    }
    XY = positions(f, z);
    for (const [a, b, e, w] of straight) {
      const ax = [XY[e][0] - XY[a][0], XY[e][1] - XY[a][1]];
      const t = Math.min(1, Math.max(0, ((XY[b][0] - XY[a][0]) * ax[0] + (XY[b][1] - XY[a][1]) * ax[1]) / Math.max(1e-12, ax[0] ** 2 + ax[1] ** 2)));
      for (const i of [0, 1]) XY[b][i] += (XY[a][i] + ax[i] * t - XY[b][i]) * w;
    }
    for (let k = 0; k < COUNT; k++) {
      // Unsure landmarks lean on the detector's 3D guess (its body model) rather than the picture.
      const wz = smoothstep(0.2, 0.6, c[k]);
      tracks[k][f] = [XY[k][0], XY[k][1], z[k] * wz + m[k][2] * (1 - wz)];
    }
  }
  tracks.lengths = lengths; // per clip, for tests and tuning
  tracks.distance = dist;
  tracks.detectorSigma = detectorSigma;
  return tracks;
}
