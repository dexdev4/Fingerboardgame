// Stook's own clips (contract §2.1): the staff (draw, stow, guard, the three-hit string, pin,
// parry, dodge), the scarecrow hide on his staff or on a post, the hits he takes, the lamp work
// and the rebuilt signature (plant, climb, hook, the post, Strike a Light, stow). clips.js calls
// `moveClips` while it builds a clip set whose profile has `moves` (profiles.js, hero) and adds
// what it returns; `signature` replaces the built-in one of that name when the profile names it
// ("strike").
//
// Timing: every clip that the game plays for a hero action is HERO_FRAMES[action].total frames
// long (play/frames.js, the sim's one source), and its marks are that action's marks plus the
// first frame of each of its windows (`active`, `chain`, `dodge`, `iframes`, `catch`, ...), so
// anim.onMark fires where the sim does the thing.
//
// The staff in his hands: a clip keys the staff's line (the rear grip's point R, his right fist,
// and the direction D toward the head end) in the hips' frame (combat), the chest's (taking it
// off the sling) or the root's (the planted staff, which stands still in the world). The right
// fist holds R and the left fist the front grip, STAFF.grips.front − rear further along D (less
// `slide`, as the shaft slides through the left hand in the jab). The reach puts the middle of a
// hand on its point, but the staff sits in the fist (STAFF.hold: the held socket on the right
// hand, mirrored on the left), so finishGrips turns each holding hand until the staff runs
// through its fist along D (the right one also rolls the hook toward the clip's hook direction),
// measures where the fists are after the IK and moves the reach points by the miss, three times:
// the fists end within a few millimetres of the keyed points. The acting layer (acting.js) puts
// the staff's grip point in the right fist and aims it at the left fist (grip 1) or along the
// right hand (grip 0), so a clip that keys the line keys the staff.
//
// The staff's place: act `draw` (0 slung, 1 in the hands, 2 planted or dropped), `grip` (the
// left hand on), `hang` (hung on the hook), `hold` (where the right fist holds it: 0 the rear
// grip, 1 the front band, the grip it takes it off the sling by). The view says where a planted
// or dropped staff stands (acting.post); a clip that only needs it there leaves draw at 2.
//
// The hide's numbers: the planted staff stands STAFF.plantBehind behind him (root −z, his back
// to it, facing the camera), sunk plantDepth, plumb, the hook toward his back; `posted` is fitted
// at build time so that its nape (STAFF.nape, carried by the chest) sits on the hook's throat with
// his root `fit.rise` above the ground and `fit.fwd` in front of the post's axis (staff.js postFit;
// the sim raises the root by NUMBERS.hide.postRise, which moves.test checks against fit.rise).
// The clips that hang on the staff (climb, hook, posted, the drops, leap, postStrike) know how the
// sim raises the root (HERO_TIMERS, the marks) and key the hands on the staff in the world.
//
// Clips start from the guard pose (combat clips with the staff in hand, played with a 3-frame
// arm fade) or from the standing posture, and they change pace smoothly (monotone cubic keys):
// no arm bone turns more than 15° (8° about itself) a frame outside the clip's `snaps`.
//
// Everything here is pure (no three.js), and sampling allocates nothing.

import { HERO_FRAMES as HF, HERO_TIMERS as HT } from "../play/frames.js";
import { STAFF, postFit } from "./staff.js";
import {
  DEG, TAU, clamp, clamp01, lerp, qangle, qbasis, qmirror, qmul, qmulInv, qrot, qrotInv, qslerp, qypr, pulse, smooth, smoother, vcross, vdot, vnorm, vreject, vset,
} from "./quat.js";

/** How many times finishGrips corrects the reach points by the fists' miss. */
const PASSES = 3;
/** The most a held hand turns from its authored angles to take the staff through its fist (degrees). */
const AIM_MAX = 180;
/**
 * The arms' fade out of a clip that ends with the right hand up at the sling (the stow, the drop,
 * the lamp; the clip's `exitArm`, s): the animator takes at least this long to bring the arms to
 * the next clip's, so the hand comes down off the shoulder at about 8° a frame, not 30.
 */
const EXIT_ARM = 0.45;

/** A hero action's length and marks (its marks, and each window's first frame), in seconds. */
export function heroTiming(action) {
  const a = HF[action];
  const marks = {};
  for (const [k, f] of Object.entries(a.marks || {})) marks[k] = f / 60;
  for (const [k, w] of Object.entries(a.windows || {})) if (!(k in marks)) marks[k] = w[0] / 60;
  return { duration: a.total / 60, marks };
}

/**
 * A keyed track of `n` values: keys = [frame, v1..vn, frame, v1..vn, ...] (frames at 60 fps,
 * rising). Between keys a monotone cubic (Fritsch–Butland tangents: it never overshoots a key,
 * holds flat between equal keys and at the ends, and passes through the others at speed).
 * Returns (t, out, at = 0) → writes the n values at time t (seconds) into out[at..at+n−1].
 */
export function track(n, keys) {
  const m = keys.length / (n + 1);
  if (!Number.isInteger(m) || m < 1) throw new Error("track: keys must be [frame, ...n values] repeated");
  const T = new Float64Array(m), V = new Float64Array(m * n), M = new Float64Array(m * n);
  for (let i = 0; i < m; i++) {
    T[i] = keys[i * (n + 1)] / 60;
    if (i && !(T[i] > T[i - 1])) throw new Error(`track: frames must rise (${keys[i * (n + 1)]})`);
    for (let c = 0; c < n; c++) V[i * n + c] = keys[i * (n + 1) + 1 + c];
  }
  for (let c = 0; c < n; c++) {
    for (let i = 1; i < m - 1; i++) {
      const d0 = (V[i * n + c] - V[(i - 1) * n + c]) / (T[i] - T[i - 1]), d1 = (V[(i + 1) * n + c] - V[i * n + c]) / (T[i + 1] - T[i]);
      if (d0 * d1 <= 0) continue;
      const h0 = T[i] - T[i - 1], h1 = T[i + 1] - T[i], w0 = 2 * h1 + h0, w1 = h1 + 2 * h0;
      M[i * n + c] = (w0 + w1) / (w0 / d0 + w1 / d1);
    }
  }
  return (t, out, at = 0) => {
    if (m === 1 || t <= T[0]) {
      for (let c = 0; c < n; c++) out[at + c] = V[c];
      return out;
    }
    if (t >= T[m - 1]) {
      for (let c = 0; c < n; c++) out[at + c] = V[(m - 1) * n + c];
      return out;
    }
    let i = 0;
    while (i < m - 2 && t > T[i + 1]) i++;
    const h = T[i + 1] - T[i], s = (t - T[i]) / h, s2 = s * s, s3 = s2 * s;
    const a0 = 2 * s3 - 3 * s2 + 1, a1 = s3 - 2 * s2 + s, b0 = 3 * s2 - 2 * s3, b1 = s3 - s2;
    for (let c = 0; c < n; c++) out[at + c] = a0 * V[i * n + c] + a1 * h * M[i * n + c] + b0 * V[(i + 1) * n + c] + b1 * h * M[(i + 1) * n + c];
    return out;
  };
}

/** Keys from objects: [[frame, {name: value}], ...] → track(names.length), each missing value from `base` (else 0). */
function keyed(names, base, list) {
  const flat = [];
  for (const [f, o] of list) {
    flat.push(f);
    for (const n of names) flat.push(o[n] ?? base[n] ?? 0);
  }
  return track(names.length, flat);
}

// The body channels a clip keys on top of its base (metres on Stook's rig, degrees): hips drop /
// sideways / forward, pelvis, spine and chest, neck, head.
const BODY = ["drop", "px", "pz", "pP", "pY", "pR", "sP", "sY", "sR", "cP", "cY", "nP", "nR", "hP", "hY", "hR"];
// The staff's line: the rear grip's point (x, y, z), direction (yaw about up, 0 = ahead, + = to
// his left; pitch, + = the head end up), the left hand's slide back from the front grip, each
// hand's hold (wR, wL), the hook's direction (hx, hy, hz) and how much the right hand rolls it there.
// Then the way each elbow points (the right's, then the left's; the reach's frame), and how much
// the right hand is aimed along the staff (ar: 1, or less while it reaches for it).
const LINE = ["x", "y", "z", "yaw", "pitch", "slide", "wR", "wL", "hx", "hy", "hz", "hw", "rpx", "rpy", "rpz", "lpx", "lpy", "lpz", "ar"];

/**
 * Stook's clips for a profile with `moves`.
 * @param {object} kit the clip kit (clips.js makeClips)
 * @param {object} profile the profile being built (its `moves` holds the options)
 * @returns {Object<string, object>} clip definitions by name
 */
export function moveClips(kit, profile) {
  const { A, B, rig, st, stand, finish, arm, reachTo, reachHips, feet, newPose } = kit;
  const L = rig.leg, standY = rig.standY;
  const GAP = STAFF.grips.front - STAFF.grips.rear;
  // The arm chains (shoulder to hand), for turning arms in their joints.
  const CHAINS = [[B.LeftShoulder, B.LeftArm, B.LeftForeArm, B.LeftHand], [B.RightShoulder, B.RightArm, B.RightForeArm, B.RightHand]];
  /** Arm `side`'s chain of `out` turned from `a` to `b` by u, joint by joint (an index loop: per frame). */
  function slerpChain(out, a, b, side, u) {
    const ch = CHAINS[side];
    for (let j = 0; j < 4; j++) qslerp(out.q[ch[j]], a.q[ch[j]], b.q[ch[j]], u);
    return out;
  }
  // Sizes scale with the rig (the moves are authored on Stook's: leg 0.82 m).
  const k = L / 0.82;
  const S = (n) => n / 60;

  // ---- the staff in the hands -------------------------------------------------------------------
  const FR_HIPS = 0, FR_CHEST = 1, FR_ROOT = 2;
  let lineFrame = FR_HIPS;
  const want = [[0, 0, 0], [0, 0, 0]], wantW = [0, 0], D = [0, 0, 0], H = [0, 0, 0];
  // How much each hand's roll about the staff is the clip's (the right: the hook toward H; the
  // left: its back away from the staff's left side) rather than the natural one (the fingers on
  // along the forearm); hold() sets the right's from hw, a post's two-hand hold sets the left's.
  let hookW = 1, leftHook = 1, aimR = 1;
  /** D from yaw and pitch (degrees). */
  function dir(out, yaw, pitch) {
    const cy = Math.cos(yaw * DEG), sy = Math.sin(yaw * DEG), cp = Math.cos(pitch * DEG), sp = Math.sin(pitch * DEG);
    return vset(out, sy * cp, sp, cy * cp);
  }
  const POLE_R = [-0.3, -0.6, -1], POLE_L = [1, -0.6, -0.2];
  /**
   * Hold the staff: the right fist on (x, y, z) (metres on Stook's rig) with the staff pointing
   * (yaw, pitch), in `frame` (FR_HIPS from the hips joint, FR_CHEST from the chest joint, FR_ROOT
   * the root's space); wR, wL: how much each hand holds; slide: the left fist this far back from
   * the front grip; the right hand rolls the hook toward (hx, hy, hz) by hw.
   */
  function hold(frame, x, y, z, yaw, pitch, wR = 1, wL = wR, slide = 0, hx = 0, hy = -1, hz = 0, hw = 0, poleR = POLE_R, poleL = POLE_L) {
    lineFrame = frame;
    dir(D, yaw, pitch);
    vset(H, hx, hy, hz);
    hookW = hw;
    const f = GAP - slide;
    vset(want[1], x * k, y * k, z * k);
    vset(want[0], want[1][0] + D[0] * f, want[1][1] + D[1] * f, want[1][2] + D[2] * f);
    wantW[1] = wR;
    wantW[0] = wL;
    for (let side = 0; side < 2; side++) {
      reqW[side] = 0;
      if (!(wantW[side] > 0)) continue;
      // A part hold reaches whole and is turned in from the arm's own pose in its joints after
      // (finishGrips): the reach's straight-line share between the two flips the arm over.
      saveArm(side);
      if (wantW[side] >= 0.05 && wantW[side] < 0.995) {
        reqW[side] = wantW[side];
        wantW[side] = 1;
      }
      const w = wantW[side];
      const p = want[side], pole = side ? poleR : poleL;
      if (frame === FR_CHEST) {
        st.arm[side].hang = lerp(st.arm[side].hang, 0, w);
        reachTo(st, side, w, p[0], p[1], p[2], "chest", pole);
      } else if (frame === FR_HIPS) reachHips(st, side, w, p[0], p[1], p[2], pole);
      else {
        // Root space: from the hips joint where it is asked to be (finishGrips puts it right).
        reachHips(st, side, w, p[0] - st.px, p[1] - (standY - st.drop), p[2] - st.pz, pole);
      }
    }
  }
  const lpR = [0, 0, 0], lpL = [0, 0, 0];
  // Each arm's reach as it was before hold() (for the part holds' own pose).
  const reqW = [0, 0], GP = newPose();
  const saved = [0, 1].map(() => ({ at: [0, 0, 0], atW: 0, atHead: 0, atHips: 0, pole: [0, 0, 0], hang: 0 }));
  function saveArm(side) {
    const a = st.arm[side], s = saved[side];
    vset(s.at, a.at[0], a.at[1], a.at[2]);
    vset(s.pole, a.pole[0], a.pole[1], a.pole[2]);
    s.atW = a.atW;
    s.atHead = a.atHead;
    s.atHips = a.atHips;
    s.hang = a.hang;
  }
  function swapArm(side) {
    const a = st.arm[side], s = saved[side];
    for (let i = 0; i < 3; i++) {
      let x = a.at[i];
      a.at[i] = s.at[i];
      s.at[i] = x;
      x = a.pole[i];
      a.pole[i] = s.pole[i];
      s.pole[i] = x;
    }
    let x = a.atW;
    a.atW = s.atW;
    s.atW = x;
    x = a.atHead;
    a.atHead = s.atHead;
    s.atHead = x;
    x = a.atHips;
    a.atHips = s.atHips;
    s.atHips = x;
    x = a.hang;
    a.hang = s.hang;
    s.hang = x;
  }
  /** hold() from a LINE track's values. */
  function holdLine(frame, v) {
    vset(lpR, v[12], v[13], v[14]);
    vset(lpL, v[15], v[16], v[17]);
    hold(frame, v[0], v[1], v[2], v[3], v[4], v[6], v[7], v[5], v[8], v[9], v[10], v[11], lpR, lpL);
    aimR = v[18];
  }

  // Forward kinematics of the arm chains in the root's space (scratch, reused).
  const CHAIN = [
    [B.Spine, B.Spine1, B.Spine2, B.LeftShoulder, B.LeftArm, B.LeftForeArm, B.LeftHand],
    [B.Spine, B.Spine1, B.Spine2, B.RightShoulder, B.RightArm, B.RightForeArm, B.RightHand],
  ];
  const cp = [0, 0, 0], cq = [0, 0, 0, 1], cv = [0, 0, 0];
  /** The root-space place and turn of chain bone `upto` (index into CHAIN[side]; −1: the hips) into cp, cq. */
  function chainTo(pose, side, upto) {
    vset(cp, pose.hips[0], pose.hips[1], pose.hips[2]);
    const qh = pose.q[B.Hips];
    cq[0] = qh[0]; cq[1] = qh[1]; cq[2] = qh[2]; cq[3] = qh[3];
    const chain = CHAIN[side];
    for (let n = 0; n <= upto; n++) {
      const i = chain[n];
      qrot(cv, cq, rig.off[i]);
      vset(cp, cp[0] + cv[0], cp[1] + cv[1], cp[2] + cv[2]);
      qmul(cq, cq, pose.q[i]);
    }
  }
  /** Where a fist holds the staff (root space). */
  function fist(pose, side, out) {
    chainTo(pose, side, 6);
    const h = STAFF.hold.at;
    qrot(out, cq, vset(cv, (side ? 1 : -1) * h[0] * k, h[1] * k, h[2] * k));
    return vset(out, cp[0] + out[0], cp[1] + out[1], cp[2] + out[2]);
  }
  // The line's frame in root space (from the pose after a finish).
  const fo = [0, 0, 0], fq = [0, 0, 0, 1];
  function frameOf(pose) {
    if (lineFrame === FR_ROOT) {
      vset(fo, 0, 0, 0);
      fq[0] = fq[1] = fq[2] = 0;
      fq[3] = 1;
    } else if (lineFrame === FR_HIPS) {
      vset(fo, pose.hips[0], pose.hips[1], pose.hips[2]);
      const q = pose.q[B.Hips];
      fq[0] = q[0]; fq[1] = q[1]; fq[2] = q[2]; fq[3] = q[3];
    } else {
      chainTo(pose, 1, 2);
      vset(fo, cp[0], cp[1], cp[2]);
      fq[0] = cq[0]; fq[1] = cq[1]; fq[2] = cq[2]; fq[3] = cq[3];
    }
  }
  const wr = [[0, 0, 0], [0, 0, 0]], Dr = [0, 0, 0], Hr = [0, 0, 0], got = [0, 0, 0], miss = [0, 0, 0];
  const hq = [0, 0, 0, 1], aq = [0, 0, 0, 1], tq = [0, 0, 0, 1], lq = [0, 0, 0, 1], va = [0, 0, 0], vb = [0, 0, 0], vc = [0, 0, 0];
  const UP = [0, 1, 0];
  // Each holding hand's authored angles and turn (the aim turns from these, not from the last pass).
  const hw = [[0, 0, 0, 1], [0, 0, 0, 1]], q0 = [[0, 0, 0, 1], [0, 0, 0, 1]];
  /**
   * Turn each holding hand so the staff runs through its fist along D (its fist's channel, the
   * hand's +z, onto D by the shortest turn; the right hand then rolls the hook toward H by hookW,
   * or by 1 − hookW the fingers on along the forearm; the left hand likewise by leftHook),
   * at most AIM_MAX from the clip's own hand angles; written back as the hand's angles.
   */
  function aimHands(pose) {
    for (let side = 0; side < 2; side++) {
      const w = wantW[side];
      if (w < 0.05) continue;
      chainTo(pose, side, 5); // the forearm
      // The fist's channel (the hand's +z) along the staff. The right hand's palm side (−y) is
      // the hook's side: it rolls the hook toward H. The left hand's back (+y) faces away from
      // the staff's left side, so its palm wraps the shaft from the outside of a two-hand hold.
      if (side) {
        vreject(vb, Hr, Dr);
        if (vdot(vb, vb) < 1e-6) vreject(vb, UP, Dr);
        vnorm(vb, vset(vb, -vb[0], -vb[1], -vb[2]));
      } else {
        vcross(vb, UP, Dr);
        if (vdot(vb, vb) < 1e-6) vset(vb, 1, 0, 0);
        vnorm(vb, vb);
      }
      // The natural roll: the fingers on along the forearm (the wrist straight), by 1 − rollW.
      let nat = 1 - (side ? hookW : leftHook);
      if (nat > 1e-4) {
        qrot(va, cq, rig.off[side ? B.RightHand : B.LeftHand]); // elbow → wrist
        vnorm(va, va);
        vreject(va, va, Dr);
        // A forearm along the staff gives no roll: the clip's takes over there.
        const sq = vdot(va, va);
        nat *= smooth((sq - 0.04) / 0.21);
        if (nat > 1e-4) {
          vnorm(va, va);
          if (side) vset(va, -va[0], -va[1], -va[2]); // the hand's +x (the right hand's fingers point −x)
          vnorm(vc, vcross(vc, Dr, va)); // its +y
          // Turn vb toward vc about D by `nat` (both are square to D).
          vcross(va, vb, vc);
          const ang = Math.atan2(vdot(Dr, va), vdot(vb, vc)) * nat, c = Math.cos(ang), s = Math.sin(ang);
          vcross(va, Dr, vb);
          vnorm(vb, vset(vb, vb[0] * c + va[0] * s, vb[1] * c + va[1] * s, vb[2] * c + va[2] * s));
        }
      }
      vnorm(vc, vcross(vc, vb, Dr));
      qbasis(aq, vc, vb, Dr);
      qmulInv(lq, cq, aq); // the hand's own turn
      const ang = qangle(q0[side], lq), most = AIM_MAX * DEG;
      qslerp(lq, q0[side], lq, clamp01(w) * (side ? clamp01(aimR) : 1) * (ang > most ? most / ang : 1));
      qmul(hw[side], cq, lq); // the hand's turn in the root's space, as aimed
      if (side) qmirror(lq, lq);
      // Back to the hand's angles (qypr: yaw = sideways, pitch = twist, roll = curl).
      const x = lq[0], y = lq[1], z = lq[2], ww = lq[3];
      const m12 = 2 * (y * z - ww * x), m02 = 2 * (x * z + ww * y), m22 = 1 - 2 * (x * x + y * y), m10 = 2 * (x * y + ww * z), m11 = 1 - 2 * (x * x + z * z);
      const h = st.arm[side].hand;
      h[0] = Math.asin(clamp(-m12, -1, 1)) / DEG;
      h[1] = Math.atan2(m02, m22) / DEG;
      h[2] = Math.atan2(m10, m11) / DEG;
    }
  }
  /** A root-space point into the reach's frame (the hips' from the hips joint, or the chest's). */
  function toReach(pose, side, p) {
    if (lineFrame === FR_CHEST) {
      chainTo(pose, side, 2);
      vset(p, p[0] - cp[0], p[1] - cp[1], p[2] - cp[2]);
      return qrotInv(p, cq, p);
    }
    const h = pose.hips;
    vset(p, p[0] - h[0], p[1] - h[1], p[2] - h[2]);
    return qrotInv(p, pose.q[B.Hips], p);
  }
  /**
   * Put each holding hand's reach point where its middle must be for its fist (turned as
   * aimHands left it) to hold the staff's point: the wrist on the point less the fist's offset,
   * the middle half a hand on along the forearm.
   */
  function placeFists(pose) {
    const o = STAFF.hold.at;
    for (let side = 0; side < 2; side++) {
      const w = wantW[side];
      if (w < 0.05) continue;
      chainTo(pose, side, 5);
      const ex = cp[0], ey = cp[1], ez = cp[2];
      qrot(va, cq, rig.off[side ? B.RightHand : B.LeftHand]);
      vnorm(va, va); // along the forearm
      qrot(vb, hw[side], vset(vb, (side ? 1 : -1) * o[0] * k, o[1] * k, o[2] * k));
      const m = 0.5 * rig.hand, p = wr[side];
      vset(miss, p[0] - vb[0] + va[0] * m, p[1] - vb[1] + va[1] * m, p[2] - vb[2] + va[2] * m);
      toReach(pose, side, miss);
      const a = st.arm[side];
      vset(a.at, miss[0], miss[1], miss[2]);
      if (ex !== ex || ey !== ey || ez !== ez) vset(a.at, 0, 0, 0);
    }
  }
  /**
   * finish(), then twice: aim the holding hands along the staff and set their reach points so the
   * fists hold its points; then once: move each reach point by where its fist still missed (the
   * trunk's clearance can push a wrist off its mark). The fists end on the keyed line.
   */
  function finishGrips(pose) {
    const part = reqW[0] > 0 || reqW[1] > 0;
    if (part) {
      // The arm's own pose for each part hold (its reach as before hold()).
      for (let side = 0; side < 2; side++) if (reqW[side] > 0) swapArm(side);
      finish(st, GP);
      for (let side = 0; side < 2; side++) if (reqW[side] > 0) swapArm(side);
    }
    finish(st, pose);
    if (wantW[0] < 0.05 && wantW[1] < 0.05) {
      wantW[0] = wantW[1] = 0;
      reqW[0] = reqW[1] = 0;
      leftHook = 1;
      aimR = 1;
      pose.act[A.hold] = clamp(st.act[A.hold], 0, 2);
      return pose;
    }
    frameOf(pose);
    for (let side = 0; side < 2; side++) {
      qrot(wr[side], fq, want[side]);
      vset(wr[side], wr[side][0] + fo[0], wr[side][1] + fo[1], wr[side][2] + fo[2]);
    }
    qrot(Dr, fq, D);
    qrot(Hr, fq, H);
    for (let side = 0; side < 2; side++) {
      const h = st.arm[side].hand;
      qypr(q0[side], h[1] * DEG, h[0] * DEG, h[2] * DEG);
      if (side) qmirror(q0[side], q0[side]);
    }
    for (let pass = 0; pass < PASSES; pass++) {
      if (pass < PASSES - 1) {
        aimHands(pose);
        placeFists(pose);
      } else {
        for (let side = 0; side < 2; side++) {
          const w = wantW[side];
          if (w < 0.05) continue;
          const a = st.arm[side];
          fist(pose, side, got);
          vset(miss, wr[side][0] - got[0], wr[side][1] - got[1], wr[side][2] - got[2]);
          const d = Math.sqrt(vdot(miss, miss)), lim = 0.12 * k;
          if (d > lim) vset(miss, (miss[0] * lim) / d, (miss[1] * lim) / d, (miss[2] * lim) / d);
          if (lineFrame === FR_CHEST) {
            chainTo(pose, side, 2);
            qrotInv(miss, cq, miss);
          } else qrotInv(miss, pose.q[B.Hips], miss);
          a.at[0] += miss[0];
          a.at[1] += miss[1];
          a.at[2] += miss[2];
        }
      }
      finish(st, pose);
    }
    if (part) for (let side = 0; side < 2; side++) if (reqW[side] > 0) slerpChain(pose, GP, pose, side, reqW[side]);
    wantW[0] = wantW[1] = 0;
    reqW[0] = reqW[1] = 0;
    leftHook = 1;
    aimR = 1;
    pose.act[A.hold] = clamp(st.act[A.hold], 0, 2); // finish() clamps the channels to 0..1
    return pose;
  }

  // ---- bodies -----------------------------------------------------------------------------------
  const bd = new Float64Array(BODY.length), ln = new Float64Array(LINE.length);
  /** Add the BODY channels in v (by w). */
  function addBody(v, w = 1) {
    st.drop += v[0] * k * w;
    st.px += v[1] * k * w;
    st.pz += v[2] * k * w;
    st.pelvis[0] += v[3] * w; st.pelvis[1] += v[4] * w; st.pelvis[2] += v[5] * w;
    st.spine[0] += v[6] * w; st.spine[1] += v[7] * w; st.spine[2] += v[8] * w;
    st.chest[0] += v[9] * w; st.chest[1] += v[10] * w;
    st.neck[0] += v[11] * w; st.neck[2] += v[12] * w;
    st.head[0] += v[13] * w; st.head[1] += v[14] * w; st.head[2] += v[15] * w;
  }

  // ---- the guard --------------------------------------------------------------------------------
  // The rear hand by his right hip, a little out and forward of it, the staff pointing ahead and
  // 8° up across the front of his waist (below the rib window), the head end about 1.2 m ahead,
  // the hook hanging down. STAFF.guard.rear is in his root space standing (the hips joint 0.935 m up).
  const G = STAFF.guard;
  const GL = {
    x: G.rear[0], y: G.rear[1] - 0.935, z: G.rear[2],
    yaw: Math.atan2(G.dir[0], G.dir[2]) / DEG, pitch: Math.asin(G.dir[1]) / DEG,
    slide: 0, wR: 1, wL: 1, hx: 0.3, hy: 1, hz: 0, hw: 1,
    rpx: POLE_R[0], rpy: POLE_R[1], rpz: POLE_R[2], lpx: POLE_L[0], lpy: POLE_L[1], lpz: POLE_L[2], ar: 1,
  };
  const GUARD_FEET = [{ x: 1.35 * rig.hipX, z: 0.12 * L, yaw: 6 }, { x: -1.3 * rig.hipX, z: -0.1 * L, yaw: 24 }];
  /** The guard's body: feet a little wider, the left one ahead, knees soft, a slow breath. */
  function guardBody(t, w = 1) {
    const br = Math.sin((TAU * t) / 2.4);
    st.drop += (0.025 + 0.004 * br) * L * w;
    st.pelvis[1] += 8 * w;
    st.spine[1] -= 6 * w;
    st.chest[0] += (-4 + 1.2 * br) * w;
    st.neck[0] += -2 * w;
    st.head[0] += 4 * w;
    feet(st, GUARD_FEET, w);
    st.kneeOut[0] += 4 * w;
    st.kneeOut[1] += 6 * w;
  }
  /** The guard's hand angles (the aim takes them on through the fists). */
  const GUARD_HAND_R = { hand: [-30, 0, 20], hang: 1 }, GUARD_HAND_L = { hand: [20, 0, 10], hang: 1 };
  function guardHands(w = 1) {
    arm(st, 1, GUARD_HAND_R, w);
    arm(st, 0, GUARD_HAND_L, w);
  }

  const clips = {};
  /** A clip definition with the hero action's timing. */
  function def(name, action, o) {
    const tm = action ? heroTiming(action) : { duration: o.duration, marks: {} };
    return { name, loop: false, duration: tm.duration, ...o, marks: { ...tm.marks, ...(o.marks || {}) }, snaps: o.snaps || [] };
  }

  clips.guard = def("guard", null, {
    loop: true, duration: 2.4,
    sample(t, pose) {
      stand(st);
      guardBody(t);
      guardHands();
      hold(FR_HIPS, GL.x, GL.y, GL.z, GL.yaw, GL.pitch, 1, 1, 0, GL.hx, GL.hy, GL.hz, GL.hw);
      st.act[A.draw] = 1;
      st.act[A.grip] = 1;
      return finishGrips(pose);
    },
  });

  // ---- the three-hit string, the pin, the parry --------------------------------------------------
  /**
   * A combat clip: the guard's body and hands, `body` (BODY keys added to the guard's) and `line`
   * (LINE keys, missing values the guard's), act draw 1 and grip 1. The keys start and end at the
   * guard (parried starts at the parry's catch).
   */
  function combat(name, action, o) {
    const body = keyed(BODY, {}, o.body), line = keyed(LINE, GL, o.line);
    return def(name, action, {
      snaps: o.snaps || [],
      sample(t, pose) {
        stand(st);
        guardBody(0);
        guardHands();
        body(t, bd);
        addBody(bd);
        line(t, ln);
        holdLine(FR_HIPS, ln);
        st.act[A.draw] = 1;
        st.act[A.grip] = 1;
        return finishGrips(pose);
      },
    });
  }
  const g = (o = {}) => ({ ...GL, ...o });

  // The jab: a lunge (hips 0.15 m forward), the right hand drives the staff forward through the
  // left hand (0.3 m); at frame 8 the head end is ≥ 1.25 m ahead of the root and still going.
  clips.jab = combat("jab", "jab", {
    snaps: [[S(6), S(11)]],
    body: [
      [0, {}],
      [4, { drop: 0.01, pz: -0.03, pY: -4, sP: -2 }],
      [10, { drop: 0.045, pz: 0.15, pY: 12, sP: 8, cP: 2, hP: -6 }],
      [15, { drop: 0.04, pz: 0.13, pY: 11, sP: 7, cP: 2, hP: -5 }],
      [25, {}],
    ],
    line: [
      [0, g()],
      [4, g({ x: -0.17, y: 0.03, z: -0.02, yaw: 12, pitch: 7, slide: -0.02 })],
      [10, g({ x: -0.08, y: 0.05, z: 0.36, yaw: 2, pitch: 4, slide: 0.3 })],
      [15, g({ x: -0.09, y: 0.05, z: 0.33, yaw: 3, pitch: 4, slide: 0.28 })],
      [25, g()],
    ],
  });

  // The sweep: the hips turn 35° and the foot end leads round, low to high.
  clips.sweep = combat("sweep", "sweep", {
    snaps: [[S(9), S(13)]],
    body: [
      [0, {}],
      [6, { drop: 0.02, pY: -12, sY: -8, cP: 2 }],
      [9, { drop: 0.03, pY: 2, sY: 0 }],
      [13, { drop: 0.04, pY: 35, sY: 12, cP: -2, hY: -12 }],
      [16, { drop: 0.04, pY: 33, sY: 11, hY: -11 }],
      [22, { drop: 0.03, pY: 18, sY: 5, hY: -5 }],
      [29, {}],
    ],
    line: [
      [0, g()],
      [6, g({ x: -0.14, y: 0.06, z: -0.02, yaw: 2, pitch: 16 })],
      [8, g({ x: -0.11, y: 0.04, z: 0.06, yaw: 18, pitch: 12, hx: 0.1 })],
      [9, g({ x: -0.06, y: 0.02, z: 0.18, yaw: 50, pitch: 6, hx: 0 })],
      [11, g({ x: -0.02, y: 0.04, z: 0.28, yaw: 84, pitch: -10, hx: 0 })],
      [13, g({ x: 0.02, y: 0.08, z: 0.3, yaw: 104, pitch: -22, hx: 0 })],
      [16, g({ x: 0.02, y: 0.09, z: 0.29, yaw: 106, pitch: -23, hx: 0 })],
      [22, g({ x: -0.06, y: 0.1, z: 0.26, yaw: 60, pitch: 4, hx: 0.15 })],
      [29, g()],
    ],
  });

  // The crook: the hook goes out at neck height, turned round his foe's neck, and heaves back
  // and down; the hips drop 0.06.
  clips.crook = combat("crook", "crook", {
    snaps: [[S(12), S(18)]],
    body: [
      [0, {}],
      [8, { drop: -0.01, sP: -4, cP: -4, hP: -4 }],
      [11, { drop: -0.01, sP: -5, cP: -4, hP: -4 }],
      [14, { drop: 0.01, pz: 0.08, pY: 6, sP: 4 }],
      [18, { drop: 0.06, pz: -0.04, pY: -4, sP: -6, cP: -4 }],
      [26, { drop: 0.06, pz: -0.03, sP: -4 }],
      [42, {}],
    ],
    line: [
      [0, g()],
      [8, g({ x: -0.14, y: 0.16, z: -0.02, yaw: 10, pitch: 18, hx: 1, hy: 0.6 })],
      [11, g({ x: -0.15, y: 0.18, z: -0.04, yaw: 10, pitch: 20, hx: 1, hy: 0.6 })],
      [14, g({ x: -0.12, y: 0.2, z: 0.2, yaw: 6, pitch: 14, slide: 0.06, hx: 1, hy: 0.1 })],
      [18, g({ x: -0.16, y: 0.06, z: -0.12, yaw: 12, pitch: -8, hx: 1, hy: -0.2 })],
      [26, g({ x: -0.16, y: 0, z: -0.08, yaw: 13, pitch: -4, hx: 1, hy: 0.4 })],
      [42, g()],
    ],
  });

  // The pin: a downward jab at a foe on the ground 0.2–1.0 m ahead; the knees bend.
  clips.pin = combat("pin", "pin", {
    body: [
      [0, {}],
      [6, { drop: -0.01, sP: -6, cP: -4 }],
      [10, { drop: 0.05, pz: 0.05, sP: 12, cP: 4, hP: 6 }],
      [12, { drop: 0.06, pz: 0.07, sP: 16, cP: 6, hP: 8 }],
      [18, { drop: 0.06, pz: 0.07, sP: 15, cP: 6, hP: 8 }],
      [29, {}],
    ],
    line: [
      [0, g()],
      [6, g({ x: -0.14, y: 0.22, z: -0.06, yaw: 10, pitch: -15 })],
      [10, g({ x: -0.12, y: 0.16, z: 0.02, yaw: 6, pitch: -42, slide: 0.05 })],
      [12, g({ x: -0.11, y: 0.1, z: 0.06, yaw: 6, pitch: -50, slide: 0.05 })],
      [18, g({ x: -0.11, y: 0.1, z: 0.06, yaw: 6, pitch: -50, slide: 0.05 })],
      [29, g()],
    ],
  });

  // The parry: the staff crosswise in front of his chest (across the blow, square to his facing)
  // by frame 3, held to frame 9, the hook turned out toward the blow. It rises from his right hip
  // to over his left shoulder (PARRY_RISE), so from the side camera it reads as a block across
  // him, not the end of a staff seen end-on.
  const PARRY_RISE = 35;
  const PARRY_LINE = g({ x: -0.24, y: 0.24, z: 0.3, yaw: 90, pitch: PARRY_RISE, hx: 0, hy: 0.3, hz: 1 });
  const PARRY_BODY = { drop: 0.03, pY: -8, sP: -4, cP: -2, hP: -4 };
  /** The staff's line a fraction u of the way from the guard to the block. */
  const parryTo = (u) => Object.fromEntries(LINE.map((k) => [k, GL[k] + (PARRY_LINE[k] - GL[k]) * u]));
  clips.parry = combat("parry", "parry", {
    snaps: [[0, S(9)]],
    body: [[0, {}], [3, PARRY_BODY], [9, PARRY_BODY], [16, { drop: 0.02, pY: -6 }], [26, {}]],
    line: [
      [0, g()],
      // Into the block at an even pace (the snap's 3 frames, a third each): keyed once at frame
      // 3, the middle frame took twice its share (the right hand turned 96° in it).
      [1, parryTo(1 / 3)],
      [2, parryTo(2 / 3)],
      [3, PARRY_LINE],
      [9, { ...PARRY_LINE, y: 0.22, z: 0.28 }],
      [16, g({ x: -0.22, y: 0.26, z: 0.24, yaw: 70, pitch: 2, hx: 0.2, hy: 0.8, hz: 0.6 })],
      [26, g()],
    ],
  });
  // Parried: from the parry's catch, the crook twists the foe's arm aside and he steps in.
  clips.parried = combat("parried", "parried", {
    body: [[0, PARRY_BODY], [6, { drop: 0.04, pz: 0.1, pY: 4, sP: 4 }], [17, {}]],
    line: [
      [0, PARRY_LINE],
      [6, g({ x: -0.16, y: 0.2, z: 0.3, yaw: 55, pitch: -22, hx: 0.3, hy: 0.4, hz: 0.8 })],
      [17, g()],
    ],
  });

  // ---- the dodge, the hits --------------------------------------------------------------------
  // A hop back (the sim moves him 1.6 m; the clip has no travel): crouch, knees tucked in the air,
  // the hat lifting (air), a soft landing. Slung, the arms fling up and forward; drawn, the carry
  // layer holds the staff (profiles.js carry.staff lists dodge).
  const dodgeBody = keyed(BODY, {}, [
    [0, {}],
    [4, { drop: 0.07, sP: 10, cP: 4, hP: -6 }],
    [7, { drop: -0.03, sP: -6, cP: -4, hP: -2 }],
    [12, { drop: -0.02, sP: 4, hP: 2 }],
    [18, { drop: 0, sP: 2 }],
    [21, { drop: 0.07, sP: 10, cP: 4, hP: 4 }],
    [26, {}],
  ]);
  const dodgeLegs = track(3, [0, 0, 0, 1, 4, 0, 0, 1, 6, 0.06, 0.2, 0, 11, 0.22, 0.6, 0, 17, 0.06, 0.2, 0, 19, 0, 0, 1, 26, 0, 0, 1]);
  const dodgeArms = track(3, [0, 0, 0, 0, 4, 25, 20, 30, 8, 50, 40, 50, 16, 45, 30, 40, 22, 15, 10, 15, 26, 0, 0, 0]);
  const v3 = new Float64Array(3);
  clips.dodge = def("dodge", "dodge", {
    snaps: [[0, S(6)]],
    sample(t, pose) {
      stand(st);
      dodgeBody(t, bd);
      addBody(bd);
      dodgeLegs(t, v3);
      for (let i = 0; i < 2; i++) {
        const f = st.foot[i];
        f.lift = v3[0] * L * (i ? 0.9 : 1);
        f.z += v3[0] * 0.25 * L;
        f.pitch = 30 * v3[1];
        f.curl = 1 - v3[1];
        f.plant = v3[2];
      }
      dodgeArms(t, v3);
      for (let i = 0; i < 2; i++) {
        const a = st.arm[i];
        a.out += v3[0];
        a.fwd += v3[1] * (i ? 1.1 : 0.9);
        a.elbow += v3[2];
      }
      st.act[A.air] = smooth(clamp01((t - S(5)) / S(3))) * (1 - smooth(clamp01((t - S(16)) / S(4))));
      st.act[A.startle] = 0.5 * Math.sin(Math.PI * clamp01(t / S(26)));
      return finish(st, pose);
    },
  });

  // A light flinch away from the blow.
  const hitBody = keyed(BODY, {}, [
    [0, {}],
    [3, { drop: 0.03, pz: -0.05, pR: 3, sP: -10, cP: -6, hP: -14, hY: 10 }],
    [8, { drop: 0.025, pz: -0.04, sP: -6, cP: -3, hP: -8, hY: 6 }],
    [26, {}],
  ]);
  const hitArms = track(3, [0, 0, 0, 0, 3, 25, 30, 50, 10, 15, 18, 30, 26, 0, 0, 0]);
  clips.hit = def("hit", "hit", {
    snaps: [[0, S(6)]],
    sample(t, pose) {
      stand(st);
      hitBody(t, bd);
      addBody(bd);
      hitArms(t, v3);
      for (let i = 0; i < 2; i++) {
        const a = st.arm[i];
        a.out += v3[0];
        a.fwd += v3[1];
        a.elbow += v3[2];
      }
      st.act[A.hurt] = 1 - smooth(clamp01(t / S(26)));
      st.act[A.startle] = Math.sin(Math.PI * clamp01(t / S(12)));
      return finish(st, pose);
    },
  });


  // ---- shared: time maps, turns, the sim's rise ------------------------------------------------
  /** A piecewise-linear map of frames: pairs [[from, to], ...] (from rising); clamped at the ends. */
  function warp(f, pairs) {
    if (f <= pairs[0][0]) return pairs[0][1];
    for (let i = 1; i < pairs.length; i++) {
      const a = pairs[i - 1], b = pairs[i];
      if (f <= b[0]) return lerp(a[1], b[1], (f - a[0]) / (b[0] - a[0]));
    }
    return pairs[pairs.length - 1][1];
  }
  /** st.<part> ([pitch, yaw, roll], degrees, qypr's order) from the turn q. */
  function setTurn(out, q) {
    const x = q[0], y = q[1], z = q[2], w = q[3];
    const m12 = 2 * (y * z - w * x), m02 = 2 * (x * z + w * y), m22 = 1 - 2 * (x * x + y * y), m10 = 2 * (x * y + w * z), m11 = 1 - 2 * (x * x + z * z);
    out[0] = Math.asin(clamp(-m12, -1, 1)) / DEG;
    out[1] = Math.atan2(m02, m22) / DEG;
    out[2] = Math.atan2(m10, m11) / DEG;
    return out;
  }
  const tq1 = [0, 0, 0, 1], tq2 = [0, 0, 0, 1];
  /** The pelvis pitched forward `pitch`° (on top of the posture's) and then turned `twist`° about its own length (+: his front toward his left). */
  function lie(pitch, twist) {
    qypr(tq1, 0, (st.pelvis[0] + pitch) * DEG, 0);
    qypr(tq2, twist * DEG, 0, 0);
    qmul(tq1, tq1, tq2);
    setTurn(st.pelvis, tq1);
  }
  const RISE = STAFF.postRise * k;
  /** How high the sim has his root on the post at frame f of `action` (play/hero.js). */
  function simRise(action, f) {
    const m = HF[action].marks || {};
    switch (action) {
      case "climb": return RISE * smooth((f - HT.climbRise[0]) / (HT.climbRise[1] - HT.climbRise[0]));
      case "climbPost": return RISE * smooth((f - HT.climbPostRise[0]) / (HT.climbPostRise[1] - HT.climbPostRise[0]));
      case "hook": return RISE;
      case "drop": case "dropDrawn": case "dropPost": return f < m.unhook ? RISE : RISE * (1 - smooth((f - m.unhook) / (m.ground - m.unhook)));
      case "postStrike": return f <= m.burst ? RISE : RISE * (1 - smooth((f - m.burst) / (m.ground - m.burst)));
      case "leap": {
        if (f < m.unhook) return RISE;
        if (f >= m.land) return 0;
        const u = (f - m.unhook) / (m.land - m.unhook);
        return RISE * (1 - u) + 2.4 * k * u * (1 - u);
      }
      default: return 0;
    }
  }
  // Whether the clip being sampled lifts the hips itself by the sim's rise (the signature, which
  // the gallery plays in place) or leaves that to the sim (the game, which raises the root).
  let selfRise = false;
  /** The rise of `action` at frame f: added to the hips (selfRise) or taken off root-space points (the game). */
  function rise(action, f) {
    const r = simRise(action, f);
    if (selfRise) {
      st.drop -= r;
      return 0;
    }
    return r;
  }

  // ---- the sling: draw, drawStrike, stow --------------------------------------------------------
  // The slung staff (STAFF.stow, the rest pose's root space) in the standing posture's hips frame:
  // the band, where the right fist takes it (hold 1), its direction and its hook. The standing
  // posture's chest pitch is the stabiliser's rest, so the sling is where the socket puts it.
  const P0 = newPose();
  stand(st);
  finish(st, P0);
  const SL = {};
  {
    const f = STAFF.stow.foot, t = STAFF.stow.tip, d = vnorm([0, 0, 0], [t[0] - f[0], t[1] - f[1], t[2] - f[2]]);
    const chest0 = [rig.off[B.Hips][0], rig.off[B.Hips][1], rig.off[B.Hips][2]];
    for (const i of [B.Spine, B.Spine1, B.Spine2]) for (let c = 0; c < 3; c++) chest0[c] += rig.off[i][c];
    const g = STAFF.grips.front, band = [f[0] + d[0] * g - chest0[0], f[1] + d[1] * g - chest0[1], f[2] + d[2] * g - chest0[2]];
    chainTo(P0, 1, 2);
    const p = qrot([0, 0, 0], cq, band), dd = qrot([0, 0, 0], cq, d), hk = qrot([0, 0, 0], cq, STAFF.stow.hook);
    vset(p, cp[0] + p[0] - P0.hips[0], cp[1] + p[1] - P0.hips[1], cp[2] + p[2] - P0.hips[2]);
    const qh = P0.q[B.Hips];
    qrotInv(p, qh, p);
    qrotInv(dd, qh, dd);
    qrotInv(hk, qh, hk);
    Object.assign(SL, { x: p[0] / k, y: p[1] / k, z: p[2] / k, yaw: Math.atan2(dd[0], dd[2]) / DEG, pitch: Math.asin(clamp(dd[1], -1, 1)) / DEG, dir: dd, hx: hk[0], hy: hk[1], hz: hk[2] });
  }
  /** The slung staff's line (right fist on the band), with changes. */
  // The right elbow out to his side at shoulder height: the hand goes back over the shoulder.
  const OVER = { rpx: -0.6, rpy: -0.2, rpz: 1.5 };
  const sl = (o = {}) => ({ x: SL.x, y: SL.y, z: SL.z, yaw: SL.yaw, pitch: SL.pitch, slide: 0, wR: 1, wL: 0, hx: SL.hx, hy: SL.hy, hz: SL.hz, hw: 0, ...OVER, ...o });
  /** The band pulled `u` m up the staff's axis out of the sling. */
  const slUp = (u, o = {}) => sl({ x: SL.x + (SL.dir[0] * u) / k, y: SL.y + (SL.dir[1] * u) / k, z: SL.z + (SL.dir[2] * u) / k, ...o });
  // The way up to the sling: the right hand out to his side and up past his ear, then back over
  // the shoulder to the band (grab), the elbow kept out to the side and a little forward the whole
  // way (a pole that never lines up with the shoulder-to-hand line, so the elbow never turns over).
  const UP_AT = 11, OUT = { rpx: -1.5, rpy: -0.3, rpz: 1.2 }, POLE_UP = { rpx: 0.2, rpy: -0.2, rpz: 1.5 };
  const upWay = (x, y, z, wR = 1, ar = 1, pole = OUT) => ({ ...sl(), x, y, z, wR, ar, ...pole });
  const REST_R = {};
  {
    fist(P0, 1, cv);
    toReach(P0, 1, cv); // the hips' frame (lineFrame is FR_HIPS here)
    Object.assign(REST_R, upWay(cv[0] / k, cv[1] / k, cv[2] / k, 1, 0, POLE_UP));
  }
  const SL_WAY = upWay(-0.5, 0.25, 0, 1, 0.5);
  // The elbow back (as it hangs), under the hand as it comes up the side (a hand raised beside
  // the head), then out and forward as the hand goes back over the shoulder.
  const UP_KEYS = [
    [0, REST_R],
    [3, upWay(-0.36, -0.12, 0.04, 1, 0.55, POLE_UP)],
    [6, upWay(-0.6, 0.38, 0.04, 1, 1, POLE_UP)],
    [8.5, upWay(-0.5, 0.74, -0.08, 1, 1, POLE_UP)],
    [UP_AT, sl()],
  ];
  // The draw (33 f): the right hand over the shoulder to the band (grab 11), up its axis out of
  // the loops (free 20: in the hand), swung forward over the shoulder outside the brim, the
  // staff sliding through the fist to the rear grip; the left hand catches the front grip (29).
  const SWING_24 = { x: -0.47, y: 0.73, z: 0.02, yaw: -40, pitch: 34, slide: 0, wR: 1, wL: 0, hx: 0.1, hy: 0.5, hz: -0.85, hw: 0.5, rpx: -1, rpy: 0.3, rpz: 0 };
  const SWING_27 = { x: -0.3, y: 0.3, z: 0.12, yaw: -6, pitch: 14, slide: 0, wR: 1, wL: 0.5, hx: 0.25, hy: 1, hz: -0.3, hw: 1, rpx: -0.6, rpy: -0.4, rpz: -0.6 };
  const drawLine = keyed(LINE, GL, [
    ...UP_KEYS,
    [20, slUp(0.22)],
    [24, SWING_24],
    [27, SWING_27],
    [29, GL],
    [33, GL],
  ]);
  // act: draw (0 → 1 from grab to free), grip (the left hand on from catch), hold (the band, then
  // the staff slides through the fist to the rear grip).
  const drawAct = track(3, [0, 0, 0, 0, 5, 0, 0, 1, 11, 0, 0, 1, 20, 1, 0, 1, 29, 1, 0, 0, 33, 1, 1, 0]);
  // The body: a turn toward the right shoulder for the grab, then the guard's.
  const drawBody = keyed(BODY, {}, [
    [0, {}],
    [9, { hY: -14, hR: -4 }],
    [20, { hY: -10 }],
    [33, {}],
  ]);
  const a3 = new Float64Array(3);
  // The reach (frames 0 → UP_AT of the draw, the plant and the lamp) and the way back down after
  // the staff is seated (the stow, the drop, the lamp's end): each right-arm joint turns from where
  // it hangs standing (P0) to its hold on the band (the clip's own pose at the grab) at one even
  // pace. The IK keys of UP_KEYS still place the hand at the grab, but between them the IK's
  // elbow pole spun the upper arm 150° about itself and back (a flip on screen while the idle
  // faded out under it).
  const DRAW_GRAB = newPose(), PLANT_GRAB = newPose(), LAMP_GRAB = newPose(), LAMP_SEAT = newPose(), DROP_SEAT = newPose();
  /** The right arm of pose (sampled at reach frame f < UP_AT) on the even turn from P0 to grab. */
  const reach = (pose, grab, f) => slerpChain(pose, P0, grab, 1, smooth(f / UP_AT));
  /** After the seat (u 0 → 1 over the clip's last frames): the right arm eased a little way down toward P0; the exit fade (exitArm) lowers it the rest of the way. */
  const lower = (pose, seat, u) => slerpChain(pose, seat, P0, 1, LOWER * smooth(u));
  const LOWER = 0.15;
  /** The draw's pose at frame f (also the stow's, backward, and the draw-strike's, faster). */
  function drawAt(f, pose) {
    drawRaw(f, pose);
    return f < UP_AT ? reach(pose, DRAW_GRAB, f) : pose;
  }
  function drawRaw(f, pose) {
    const t = S(f), w = smooth((f - 18) / 15);
    stand(st);
    drawBody(t, bd);
    addBody(bd);
    guardBody(0, w);
    guardHands(w);
    drawLine(t, ln);
    holdLine(FR_HIPS, ln);
    drawAct(t, a3);
    st.act[A.draw] = a3[0];
    st.act[A.grip] = a3[1];
    st.act[A.hold] = a3[2];
    return finishGrips(pose);
  }
  // Two parts of the draw are faster than an arm turns in a frame anywhere else (snaps): the
  // reach from the hip over the shoulder to the band (each joint's one even turn, the upper arm's
  // about 170° in the 11 frames to the grab) and the swing from over the shoulder down into the
  // guard (22–29).
  // Out of a run the right hand comes off the hat (the animator's via) within the reach's snap,
  // so the reach for the sling and a draw-strike's jab are not left waiting on it.
  const DRAW_VIA = 0.5;
  clips.draw = def("draw", "draw", { viaFade: DRAW_VIA, snaps: [[S(1), S(UP_AT)], [S(22), S(29)]], sample: (t, pose) => drawAt(t * 60, pose) });
  // The draw-strike: the same path, faster up to the catch, into the jab's start (the guard).
  // The reach in 8 frames (the draw's 11), the band up out of the loops in 4; out of a run the
  // hand still coming off the hat (the via) is part of the first snap.
  const DS = [[0, 0], [8, UP_AT], [12, 20], [24, 29], [27, 33]];
  clips.drawStrike = def("drawStrike", "drawStrike", { viaFade: DRAW_VIA, snaps: [[S(1), S(12)], [S(14), S(27)]], sample: (t, pose) => drawAt(warp(t * 60, DS), pose) });
  // The stow: the draw backward (the left hand off by lift, back over the shoulder by over, seated
  // in the loops by seat), the hand starting down at the end; the exit fade (exitArm, 0.45 s)
  // lowers it the rest of the way on the reach's even turn, backward.
  const SW = [[0, 33], [10, 29], [22, 20], [32, 11], [36, 8]];
  clips.stow = def("stow", "stow", { exitArm: EXIT_ARM, snaps: [[S(10), S(20)]], sample: (t, pose) => drawAt(warp(t * 60, SW), pose) });

  // ---- planting it, and the posts ---------------------------------------------------------------
  // The planted staff stands plumb STAFF.plantBehind behind his root (he has his back to it), its
  // foot plantDepth under the ground. A point `h` m above the ground on it is (0, h, −behind) in
  // root space; the right fist on it holds the staff `h + plantDepth` from the foot:
  // hold = (h + plantDepth − rear) / (front − rear).
  const BEHIND = STAFF.plantBehind * k;
  const holdAt = (h) => (h + STAFF.plantDepth - STAFF.grips.rear) / GAP;
  const HOOK_TO_HIM = { hx: 0, hy: 0, hz: 1, hw: 0 };
  /** The right fist on the planted staff `h` m up (hips-frame line for the standing posture). */
  // The elbow out and back while the hand is behind his back.
  const BACK_POLE = { rpx: -1.2, rpy: -0.2, rpz: -0.8 };
  const onPost = (h, o = {}) => ({ x: 0.01, y: h - standY, z: -BEHIND, yaw: -180, pitch: 88, slide: 0, wR: 1, wL: 0, ...HOOK_TO_HIM, ...BACK_POLE, ar: 1, ...o });
  const FIST_H = 1.1 * k; // where his right fist drives it down (behind the small of his back)
  const DRIVE = 0.12 * k; // how far he drives it into the ground
  // The plant from the sling (39 f): the hand over the shoulder to the band and the staff up out
  // of the loops (the draw's way, the turn done by 12), down his back plumb behind him and driven
  // into the ground behind his heels (thunk 30); his hand stays on it (the climb or the idle's
  // fade takes it from there). The view turns him to face the camera meanwhile.
  // Down his back: the staff plumb behind him, the hand by his right hip, the elbow out and back.
  const DOWN_BACK = { ...slUp(0.12), x: -0.16, y: 0.36, z: -0.24, yaw: -150, pitch: 72, ...BACK_POLE };
  const plantLine = keyed(LINE, GL, [
    ...UP_KEYS,
    [13, sl()],
    [18, slUp(0.12)],
    [23, DOWN_BACK],
    [27, onPost(FIST_H + DRIVE)],
    [30, onPost(FIST_H)],
    [33, onPost(FIST_H)],
    [39, onPost(FIST_H + 0.02)],
  ]);
  const plantAct = track(2, [0, 0, 1, 12, 0, 1, 18, 1, 1, 23, 1.3, holdAt(FIST_H), 27, 1.8, holdAt(FIST_H), 30, 2, holdAt(FIST_H), 39, 2, holdAt(FIST_H)]);
  const plantBody = keyed(BODY, {}, [
    [0, {}],
    [9, { hY: -14, hR: -4 }],
    [17, { hY: -10 }],
    [24, { sP: -4, cP: -3, hP: -6 }],
    [30, { sP: 8, cP: 3, hP: 6 }],
    [34, { sP: 3 }],
    [39, {}],
  ]);
  function plantAt(f, pose) {
    plantRaw(f, pose);
    return f < UP_AT ? reach(pose, PLANT_GRAB, f) : pose;
  }
  function plantRaw(f, pose) {
    const t = S(f);
    stand(st);
    plantBody(t, bd);
    addBody(bd);
    plantLine(t, ln);
    holdLine(FR_HIPS, ln);
    plantAct(t, a3);
    st.act[A.draw] = a3[0];
    st.act[A.hold] = a3[1];
    return finishGrips(pose);
  }
  clips.plant = def("plant", "plantStowed", { snaps: [[S(1), S(UP_AT)]], sample: (t, pose) => plantAt(t * 60, pose) });

  // From the guard (24 f): the left hand lets go, the right swings the staff up and plumb behind
  // him (turned 10) and drives it down (thunk 16).
  // The draw's swing backward (guard to over the shoulder by 8), then the plant's way down his
  // back (plumb behind him by 13) and the drive (thunk 16).
  const plantDrawnLine = keyed(LINE, GL, [
    [0, GL],
    [2, SWING_27],
    [4, SWING_24],
    [7, slUp(0.12, { rpx: -1, rpy: 0.1, rpz: -0.3 })],
    [11, DOWN_BACK],
    [13, onPost(FIST_H + DRIVE)],
    [16, onPost(FIST_H)],
    [24, onPost(FIST_H + 0.02)],
  ]);
  // act: draw (1 until the staff is on its way down his back, 2 at thunk), grip (the left hand
  // off), hold (the staff slides up through the fist to the band as it swings over).
  const plantDrawnAct = track(3, [0, 1, 1, 0, 2, 1, 0, 0.22, 4, 1, 0, 0.56, 7, 1, 0, 1, 11, 1.3, 0, holdAt(FIST_H), 13, 1.8, 0, holdAt(FIST_H), 16, 2, 0, holdAt(FIST_H), 24, 2, 0, holdAt(FIST_H)]);
  const plantDrawnBody = keyed(BODY, {}, [[0, {}], [8, { sP: -4, cP: -3, hP: -4 }], [16, { sP: 8, cP: 3, hP: 6 }], [20, { sP: 3 }], [24, {}]]);
  /** The planted-from-guard pose at frame f (also pull and the drawn drop, backward). */
  function plantDrawnAt(f, pose) {
    const t = S(f), w = 1 - smooth(f / 10);
    stand(st);
    guardBody(0, w);
    guardHands(w);
    plantDrawnBody(t, bd);
    addBody(bd);
    plantDrawnLine(t, ln);
    holdLine(FR_HIPS, ln);
    plantDrawnAct(t, a3);
    st.act[A.draw] = a3[0];
    st.act[A.grip] = a3[1];
    st.act[A.hold] = a3[2];
    return finishGrips(pose);
  }
  // The swing from the guard over the shoulder and down his back is the draw's swing and the
  // plant's way down in 13 frames (faster than an arm turns elsewhere: a snap).
  clips.plantDrawn = def("plantDrawn", "plantDrawn", { snaps: [[S(0), S(13)]], sample: (t, pose) => plantDrawnAt(t * 60, pose) });

  // ---- on the post ----------------------------------------------------------------------------------
  // The scarecrow: arms out along an unseen crossbar, wrists hanging, the head lolled, the legs
  // hanging free. Fitted (staff.js postFit) so the collar's nape sits on the hook's throat with his
  // root STAFF.postRise up: `fit` (rise, fwd: his root this far in front of the staff's axis).
  let swayW = 1;
  function crossArms(t, w) {
    const sway2 = swayW * Math.sin((TAU * t) / 6 + 1.3);
    for (let i = 0; i < 2; i++) {
      const a = st.arm[i];
      a.out = lerp(a.out, 86 + 1.2 * sway2 * (i ? 1 : -1), w);
      a.fwd = lerp(a.fwd, 2, w);
      a.elbow = lerp(a.elbow, 8, w);
      a.in = lerp(a.in, 0, w);
      a.hang = lerp(a.hang, 1, w);
      a.hand[2] = lerp(a.hand[2], -40, w);
      a.hand[0] = lerp(a.hand[0], 0, w);
      a.shrug += 6 * w;
    }
  }
  /** The legs hanging free: toes pointed, the right a little higher and ahead. */
  function crossLegs(w) {
    for (let i = 0; i < 2; i++) {
      const f = st.foot[i];
      f.plant = lerp(f.plant, 0, w);
      f.pitch = lerp(f.pitch, 46 + (i ? 6 : 0), w);
      f.curl = lerp(f.curl, 0, w);
      f.lift = lerp(f.lift, (0.02 + (i ? 0.025 : 0)) * k, w);
      f.z = lerp(f.z, (i ? 0.03 : -0.01) * k, w);
      f.x = lerp(f.x, (i ? -0.8 : 0.8) * rig.hipX, w);
    }
    st.kneeOut[0] += 6 * w;
    st.kneeOut[1] += 4 * w;
  }
  /** The body on the hook: the stoop straightened against the staff, the head lolled; wind sway. */
  function crossBody(t, w) {
    const sway = swayW * Math.sin((TAU * t) / 6);
    // Wind: the legs swing a little under him (±1.5°), the chest stays on the hook.
    st.pelvis[2] += 1.5 * sway * w;
    st.spine[2] -= 1.5 * sway * w;
    st.pelvis[0] -= 4 * w;
    st.spine[0] -= 6 * w;
    st.chest[0] -= 4 * w;
    st.neck[0] += 14 * w;
    st.head[0] += 10 * w;
    st.neck[2] += 8 * w;
    st.head[2] += 14 * w;
    st.head[1] += 6 * w;
  }
  function cross(t, w) {
    crossArms(t, w);
    crossLegs(w);
    crossBody(t, w);
  }
  let postDrop = 0, postFwd = 0;
  /** The posted pose (the hips moved by postDrop and postFwd; t: the sway's time). */
  function postedAt(t, w = 1) {
    st.drop += postDrop * w;
    st.pz += postFwd * w;
    cross(t, w);
  }
  // Fitted so that the hook holds him with his root STAFF.postRise up and the staff's axis
  // plantBehind behind his root, where he planted it: the hips are moved until postFit agrees.
  const fit = (() => {
    stand(st);
    postedAt(0);
    const first = postFit(rig, finish(st, newPose()), P0);
    postDrop = STAFF.postRise * k - first.rise;
    postFwd = first.fwd - BEHIND;
    stand(st);
    postedAt(0);
    return postFit(rig, finish(st, newPose()), P0);
  })();
  const POST_Z = -fit.fwd; // the staff's axis in root space while he is on it (= −plantBehind)
  /** The fists on the planted staff over his head (root space, y as in the world less the rise r). */
  const SHAFT_POLE_R = [-0.8, 0.3, 0.6], SHAFT_POLE_L = [0.8, 0.3, 0.6];
  function shaftHands(yR, yL, wR, wL, r) {
    hold(FR_ROOT, 0.01, (yR - r) / k, POST_Z / k + 0.01, 0, 89.9, wR, wL, GAP - (yL - yR) / k, 0, 0, 1, 0, SHAFT_POLE_R, SHAFT_POLE_L);
    leftHook = 0;
  }

  // The climb (33 f): both hands back over his head to the shaft, a pull, his boots walking up it
  // (feetOff 12; the sim lifts his root 0.17 m over 12–33).
  const climbHands = track(4, [0, 0, 0, 1.45, 1.4, 6, 0.8, 0.6, 1.56, 1.5, 10, 1, 1, 1.56, 1.62, 33, 1, 1, 1.56, 1.62]);
  const climbLegs = track(4, [0, 0, 0, 0, 1, 12, 0, 0, 0, 1, 16, 0.1, 0.02, 20, 0.3, 21, 0.04, 0.1, 30, 0, 26, 0.09, 0.04, 40, 0, 33, 0.03, 0.04, 46, 0]);
  const climbBody = keyed(BODY, {}, [[0, {}], [8, { drop: 0.03, sP: -2, cP: -6, nP: 6, hP: 8 }], [12, { drop: 0.05, sP: -2, cP: -6, nP: 6, hP: 8 }], [22, { drop: -0.01, cP: -4, nP: 8, hP: 6 }], [33, { cP: -4, nP: 10, hP: 6 }]]);
  const a4 = new Float64Array(4);
  /** The climb's legs at frame f: boots walking up the shaft, then hanging. */
  function climbLegsAt(f) {
    climbLegs(S(f), a4);
    for (let i = 0; i < 2; i++) {
      const ft = st.foot[i];
      ft.lift = (i ? a4[1] : a4[0]) * k;
      ft.z -= 0.06 * k * smooth((f - 10) / 8);
      ft.pitch = a4[2];
      ft.curl = 1 - smooth((f - 12) / 10);
      ft.plant = a4[3];
    }
  }
  function climbAt(action, f, pose) {
    const t = S(f);
    stand(st);
    climbBody(t, bd);
    addBody(bd);
    climbLegsAt(f);
    const r = rise(action, f);
    climbHands(t, a4);
    shaftHands(a4[2] * k, a4[3] * k, a4[0], a4[1], r);
    st.act[A.draw] = action === "climbPost" ? 0 : 2;
    st.act[A.hang] = smooth((f - 12) / 21);
    return finishGrips(pose);
  }
  // The reach from his sides back over his head to the shaft (10 frames: a snap).
  clips.climb = def("climb", "climb", { snaps: [[S(0), S(10)]], sample: (t, pose) => climbAt("climb", t * 60, pose) });

  // The hook (15 f): the collar catches on the hook (caught 4), he drops 3 cm onto it and bounces;
  // his hands leave the shaft and go out along the crossbar.
  const hookDrop = track(1, [0, 0, 4, 0, 7, 0.03, 10, -0.006, 13, 0.004, 15, 0]);
  const HA = newPose();
  /** The hook's body at frame f (st filled, not finished; w: how far into the posted pose). */
  function hookBody(f, w) {
    stand(st);
    climbBody(S(33), bd);
    addBody(bd, 1 - w);
    hookDrop(S(f), a3);
    st.drop += a3[0] * k + postDrop * w;
    st.pz += postFwd * w;
    climbLegsAt(33);
    crossLegs(w);
    crossBody(0, w);
    st.act[A.draw] = 2;
    st.act[A.hang] = 1;
  }
  function hookAt(f, pose, r0 = null) {
    // The hands let go of the shaft and the arms go out along the crossbar: each arm bone turns
    // from its hold on the shaft to the crossbar's at an even pace (u), not through the reach.
    const w = smooth((f - 3) / 12), u = smooth((f - 4) / 11);
    const r = r0 ?? rise("hook", f);
    if (u < 1) {
      // The hold as he lets go (caught), kept in the arm's own joints from there.
      const f0 = Math.min(f, 4);
      hookBody(f0, smooth((f0 - 3) / 12));
      shaftHands(1.56 * k, 1.62 * k, 1, 1, r0 ?? rise("hook", f0));
      finishGrips(HA);
    }
    hookBody(f, w);
    crossArms(0, 1);
    finishGrips(pose);
    if (u < 1) for (let side = 0; side < 2; side++) slerpChain(pose, HA, pose, side, u);
    return pose;
  }
  // Caught, his arms are flung out to the crossbar in the 11 frames left (faster than an arm
  // turns anywhere else: a snap), each joint turning at an even pace so nothing flips.
  clips.hook = def("hook", "hook", { snaps: [[S(4), S(15)]], sample: (t, pose) => hookAt(t * 60, pose) });

  clips.posted = def("posted", null, {
    // fit: staff.js postFit of the posted pose, measured from `standing` (the standing posture).
    loop: true, duration: 6, fit, standing: P0,
    sample(t, pose) {
      stand(st);
      if (selfRise) st.drop -= RISE;
      postedAt(t);
      st.act[A.draw] = 2;
      st.act[A.hang] = 1;
      st.act[A.dark] = 0.8;
      return finish(st, pose);
    },
  });

  // The existing post (42 f): the climb onto it (feetOff 18) and the collar caught (38); the
  // staff stays slung.
  const CP = [[0, 0], [18, 12], [34, 33]];
  clips.climbPost = def("climbPost", "climbPost", {
    snaps: [[S(0), S(15)], [S(36), S(42)]],
    sample(t, pose) {
      const f = t * 60;
      if (f <= 34) return climbAt("climbPost", warp(f, CP), pose);
      hookAt(warp(f, [[34, 0], [42, 15]]), pose, selfRise ? 0 : RISE);
      st.act[A.draw] = 0;
      pose.act[A.draw] = 0;
      return pose;
    },
  });

  // ---- off the post -------------------------------------------------------------------------------
  /**
   * Sliding down the post (st filled, not finished): the arms in from the crossbar and the hands
   * on the shaft over his head, sliding down it as the sim lowers him from unhook to ground; the
   * legs reach down and land (knees giving), standing by ground + 5.
   */
  function descent(action, f, hands = true) {
    const m = HF[action].marks, u = clamp01((f - m.unhook) / (m.ground - m.unhook)), t = S(f);
    stand(st);
    const wc = 1 - smooth(f / (m.unhook + 4));
    crossBody(t, wc);
    crossArms(t, wc);
    crossLegs(1 - smooth(u));
    st.drop += postDrop * (1 - smooth(u)) + 0.06 * k * pulse(f, m.ground - 2, m.ground + 1, m.ground + 2, m.ground + 6);
    st.act[A.hang] = 1 - smooth(u);
    const r = rise(action, f);
    // The hands are on the shaft from the start (the arms turn in from the crossbar and off the
    // shaft in the joints: see fromCrossbar and armsMix).
    if (hands) {
      const y = (1.56 - 0.14 * smooth(u)) * k;
      shaftHands(y, y + 0.06 * k, 1, 1, r);
    }
    return r;
  }
  const HB = newPose();
  /** Each arm in mask (1 left, 2 right) of pose turned from a's toward pose's at an even pace u. */
  function armsMix(pose, a, u, mask = 3) {
    if (u < 1) for (let side = 0; side < 2; side++) if (mask & (1 << side)) slerpChain(pose, a, pose, side, Math.max(0, u));
    return pose;
  }
  /**
   * The descent's crossbar start: over the first 7 frames each arm bone turns from the crossbar
   * (posted, into HA) to its hold on the shaft at an even pace (the hook's, backward).
   */
  function fromCrossbar(action, f) {
    const u = smooth(f / 7);
    if (u < 1) {
      descent(action, 0, false);
      finishGrips(HA);
    }
    return u;
  }
  // Landed, the right hand stays on the shaft over his head (where the slide down left it) and
  // the left lets go; at pull he yanks the staff up out of the ground and lowers it across his
  // back into the loops (seat 50), the hand starting down to his side (the exit fade takes it on).
  const OVER_POST = onPost(1.42 * k, { yaw: 0, pitch: 89.9, slide: GAP - 0.06, wL: 1, rpx: -0.8, rpy: 0.3, rpz: 0.6, lpx: 0.8, lpy: 0.3, lpz: 0.6 });
  const dropLine = keyed(LINE, GL, [
    [21, { ...OVER_POST, wL: 0 }],
    [33, { ...OVER_POST, wL: 0 }],
    [37, { ...OVER_POST, y: OVER_POST.y + DRIVE, wL: 0 }],
    [44, slUp(0.22)],
    [50, sl()],
    [52, upWay(-0.5, 0.74, -0.08, 1, 1, POLE_UP)],
    [54, upWay(-0.6, 0.38, 0.04, 1, 1, POLE_UP)],
  ]);
  const dropAct = track(2, [21, 2, holdAt(1.42 * k), 33, 2, holdAt(1.42 * k), 37, 1, holdAt(1.42 * k), 44, 1, 1, 50, 0, 1, 54, 0, 1]);
  const WL = LINE.indexOf("wL");
  /** The drop at frame f into pose (wl ≥ 0: the left hand's hold weight from ground on). */
  function dropAt(f, pose, wl) {
    descent("drop", f, f < 21);
    st.act[A.draw] = 2;
    if (f >= 21) {
      dropLine(S(f), ln);
      ln[WL] = wl;
      holdLine(FR_HIPS, ln);
      leftHook = 0;
      dropAct(S(f), a3);
      st.act[A.draw] = a3[0];
      st.act[A.hold] = a3[1];
    }
    return finishGrips(pose);
  }
  // Snaps: the arms in from the crossbar to the shaft before unhook, and the left arm off the
  // shaft over his head as he lands (each joint turning at an even pace: a fast swing, no flip).
  clips.drop = def("drop", "drop", {
    exitArm: EXIT_ARM,
    snaps: [[S(0), S(7)], [S(21), S(28)]],
    sample(t, pose) {
      const f = t * 60, u = fromCrossbar("drop", f), ul = smooth((f - 21) / 7);
      if (f >= 21 && ul < 1) dropAt(f, HB, 1);
      dropAt(f, pose, 0);
      // Seated (50): the hand starts down; the exit fade does the rest.
      if (f > 50) lower(pose, DROP_SEAT, (f - 50) / 4);
      if (f >= 21) armsMix(pose, HB, ul, 1);
      return armsMix(pose, HA, u);
    },
  });
  // Off an existing post (30 f): the slide down, the hands off the shaft as he lands (ground 24).
  clips.dropPost = def("dropPost", "dropPost", {
    snaps: [[S(0), S(7)], [S(22), S(29)]],
    sample(t, pose) {
      const f = t * 60, u = fromCrossbar("dropPost", f), ur = smooth((f - 22) / 7);
      if (ur > 0 && ur < 1) {
        descent("dropPost", f, true);
        finishGrips(HB);
      }
      descent("dropPost", f, ur <= 0);
      finishGrips(pose);
      if (ur > 0) armsMix(pose, HB, ur);
      return armsMix(pose, HA, u);
    },
  });
  // Off his own post drawn (46 f): the hand back to the shaft, the pull (30) and the swing into
  // the guard at the pull's pace (the planting from the guard, backward: 16 frames, a snap).
  const DROP_DRAWN = [[28, 24], [30, 16], [38, 6], [46, 0]];
  const dropDrawnLine = keyed(LINE, GL, [[21, { ...OVER_POST, wL: 0 }], [28, onPost(FIST_H + 0.02)]]);
  /** The drawn drop before the pull (f < 28) into pose (wl: the left hand's weight from ground). */
  function dropDrawnAt(f, pose, wl) {
    descent("dropDrawn", f, f < 21);
    st.act[A.draw] = 2;
    if (f >= 21) {
      // Landed: the right hand slides down the shaft to behind the small of his back.
      dropDrawnLine(S(f), ln);
      ln[WL] = wl;
      holdLine(FR_HIPS, ln);
      leftHook = 0;
    }
    return finishGrips(pose);
  }
  clips.dropDrawn = def("dropDrawn", "dropDrawn", {
    snaps: [[S(0), S(7)], [S(21), S(28)], [S(30), S(46)]],
    sample(t, pose) {
      const f = t * 60;
      if (f >= 28) {
        // The staff leaves the ground over the three frames from pull (draw 2 → 1 evenly).
        plantDrawnAt(warp(f, DROP_DRAWN), pose);
        pose.act[A.draw] = f <= 30 ? 2 : lerp(2, 1, (f - 30) / 3);
        return pose;
      }
      if (f > 21) {
        // Landed: the left hand lets go over his head and the right slides down the shaft to
        // behind his back, each arm joint on one even turn from ground to 28 (the IK between
        // swung the left arm through a half turn and back: a flip).
        dropDrawnAt(f, pose, 0);
        const ul = smooth((f - 21) / 7);
        slerpChain(pose, DD_LAND, DD_BACK, 0, ul);
        return slerpChain(pose, DD_LAND, DD_BACK, 1, ul);
      }
      const u = fromCrossbar("dropDrawn", f);
      if (f >= 21) dropDrawnAt(f, HB, 1);
      dropDrawnAt(f, pose, 0);
      if (f >= 21) armsMix(pose, HB, 0, 1);
      return armsMix(pose, HA, u);
    },
  });
  const DD_LAND = newPose(), DD_BACK = newPose();
  // His staff out of an empty post (24 f): the planting from the guard, backward: the hand to
  // the shaft (grip 8), the heave (free 16), the guard.
  const PULL = [[0, 20], [8, 16], [16, 6], [24, 0]];
  // Snaps: the hand onto the shaft from his side, and the planting from the guard backward.
  clips.pull = def("pull", "pull", { snaps: [[S(0), S(8)], [S(10), S(24)]], sample: (t, pose) => plantDrawnAt(warp(t * 60, PULL), pose) });

  // The leap (33 f): his right hand from the crossbar to the shaft over his head (by unhook 4),
  // a push off the post that yanks the staff up out of the ground with him (airborne 8: in the
  // hand; the sim flies him), the staff brought over the shoulder (free 14) and swung into both
  // hands (the draw's swing), knees tucked, landing (30) in the guard.
  const LEAP_SWING = [[14, 20], [26, 29], [30, 33]];
  const leapLegs = track(3, [0, 0.03, 46, 0, 3, 0.12, 30, 0, 6, 0.02, 20, 0, 9, 0.05, 10, 0, 18, 0.26, 20, 0, 26, 0.12, 10, 0, 30, 0, 0, 1, 33, 0, 0, 1]);
  const leapBody = keyed(BODY, {}, [[0, {}], [3, { drop: 0.04, sP: 6, cP: 4, hP: -4 }], [7, { drop: -0.03, sP: -6, cP: -4, hP: -6 }], [18, { drop: -0.01, sP: 4, hP: 2 }], [30, { drop: 0.07, sP: 8, cP: 3, hP: 4 }], [33, {}]]);
  const LEAP_Y = 1.5 * k; // where the right hand takes the shaft (world height, on the post)
  /** The leap's body at frame f (st filled; arms: the crossbar's share). */
  function leapBase(f, arms = 1 - smooth(f / 8)) {
    const t = S(f);
    stand(st);
    const wc = 1 - smooth(f / 8);
    crossBody(t, wc);
    crossArms(t, arms);
    st.drop += postDrop * wc;
    leapBody(t, bd);
    addBody(bd);
    guardBody(0, smooth((f - 24) / 9));
    leapLegs(t, a3);
    for (let i = 0; i < 2; i++) {
      const ft = st.foot[i];
      ft.lift = a3[0] * k * (i ? 0.9 : 1);
      ft.pitch = a3[1];
      ft.curl = 1 - smooth(a3[1] / 30);
      ft.plant = a3[2];
    }
    st.act[A.hang] = 1 - smooth(f / 8);
    st.act[A.air] = smooth((f - 6) / 4) * (1 - smooth((f - 27) / 4));
  }
  /** The leap's swing from free (14) into the guard (the draw's from its free). */
  function leapSwing(f, pose) {
    const g_ = warp(f, LEAP_SWING);
    leapBase(f);
    guardHands(smooth((f - 20) / 10));
    drawLine(S(g_), ln);
    holdLine(FR_HIPS, ln);
    drawAct(S(g_), a3);
    st.act[A.draw] = 1;
    st.act[A.grip] = a3[1];
    st.act[A.hold] = a3[2];
    return finishGrips(pose);
  }
  clips.leap = def("leap", "leap", {
    // Snaps: the arm in from the crossbar to the shaft (4 frames to unhook), the push off that
    // yanks the staff out and brings it from over his head to over the shoulder (to free 14), and
    // the draw's swing into the guard; the joints turn at an even pace throughout.
    snaps: [[S(0), S(14)], [S(16), S(26)]],
    sample(t, pose) {
      const f = t * 60;
      if (f >= 14) return leapSwing(f, pose);
      const u0 = smooth(f / 4), u1 = smooth((f - 8) / 6);
      if (u0 < 1) {
        leapBase(0, 1);
        finishGrips(HA);
      }
      if (u1 > 0) leapSwing(14, HB);
      leapBase(f);
      // The hand keeps its place by his root: on the shaft until unhook, then it lifts the staff.
      shaftHands(LEAP_Y, LEAP_Y + 0.06 * k, 1, 0, RISE);
      st.act[A.draw] = 2 - smooth((f - 4) / 4);
      st.act[A.hold] = lerp(holdAt(LEAP_Y), 1, u1);
      finishGrips(pose);
      armsMix(pose, HA, u0);
      if (u1 > 0) for (let side = 0; side < 2; side++) slerpChain(pose, pose, HB, side, u1);
      return pose;
    },
  });

  // Strike a Light from the post (66 f): the charge (the flame pinched to a bead that swells, a
  // tremble), the burst (21): arms flung wide, the head thrown back, the jaw dropped; down the
  // post (the sim lowers him to the ground at 48), the hand back to the shaft, and the staff out
  // of the ground into the guard.
  const STRIKE_GUARD = [[48, 16], [66, 0]];
  const strikeArms = track(3, [0, 0, 0, 0, 18, 6, 10, 30, 21, 34, 30, -20, 30, 30, 22, -16, 40, 0, 0, 0]);
  /** Strike a Light's body before the ground (st filled, not finished); wr: the hand's share. */
  function strikeBody(f, wr) {
    const t = S(f), m = HF.postStrike.marks;
    const snap = pulse(f, m.burst - 1, m.burst + 1, m.burst + 10, m.burst + 22);
    const u = clamp01((f - m.burst) / (m.ground - m.burst));
    stand(st);
    const wc = 1 - smooth((f - m.burst) / 12);
    crossBody(t, wc * (1 - snap));
    crossArms(t, wc);
    crossLegs(1 - smooth(u));
    // A give in the knees as he comes down, straightened again by the ground (48), where the
    // drawn plant takes over: held to the ground, it popped the hips up 3-5 cm in one frame.
    st.drop += postDrop * (1 - smooth(u)) + 0.045 * k * pulse(f, 38, 42, 42, m.ground);
    // The tremble while the charge builds, then the head thrown back.
    const hold_ = smooth(f / 12) * (1 - snap);
    const tr = hold_ * Math.sin(TAU * 9 * t);
    st.spine[2] += 0.8 * tr;
    st.head[1] += 1.2 * tr;
    st.chest[0] -= 10 * snap;
    st.neck[0] -= (20 + 14) * snap;
    st.head[0] -= 36 * snap;
    strikeArms(t, a3);
    for (let i = 0; i < 2; i++) {
      const a = st.arm[i];
      a.out += a3[0];
      a.fwd += a3[1];
      a.hand[2] += a3[2];
    }
    rise("postStrike", f);
    plantDrawnBody(S(16), bd);
    addBody(bd, wr);
    st.act[A.draw] = 2;
    st.act[A.hold] = holdAt(FIST_H);
    st.act[A.hang] = 1 - smooth((f - m.burst) / 14);
    st.act[A.charge] = smooth(f / m.burst) * (1 - smooth((f - m.burst) / 3));
    // The pips gutter to coals on the post and relight one at a time after the burst (right first).
    st.act[A.dark] = lerp(0.8, 1, smooth(f / 16)) * (1 - smooth((f - m.burst + 2) / 22));
    st.act[A.burst] = smooth((f - m.burst + 2) / 2) * (1 - smooth((f - m.burst - 6) / 18));
    st.act[A.gape] = snap;
  }
  clips.postStrike = def("postStrike", "postStrike", {
    snaps: [[S(51), S(66)]],
    sample(t, pose) {
      const f = t * 60, m = HF.postStrike.marks;
      if (f >= m.ground) return plantDrawnAt(warp(f, STRIKE_GUARD), pose);
      // The right hand back to the shaft, as the planting from the guard ends: the arm turns in
      // its joints from its own pose to the hold (built whole into HB), not through the reach.
      const wr = smooth((f - 25) / 23);
      if (wr > 0) {
        strikeBody(f, wr);
        plantDrawnLine(S(16), ln);
        holdLine(FR_HIPS, ln);
        finishGrips(HB);
      }
      strikeBody(f, wr);
      finishGrips(pose);
      if (wr > 0) slerpChain(pose, pose, HB, 1, wr);
      return pose;
    },
  });

  // ---- knocked down, grabbed --------------------------------------------------------------------
  // Whole-body keys: [drop, forward, pitch (the pelvis pitched forward), twist (turned about its
  // length, + his front toward his left), spine pitch, head pitch, head yaw]; legs [z, lift, toe
  // pitch, plant]; arms added to the posture [out, fwd, elbow] left then right.
  const tmp7 = new Float64Array(7), tmp4 = new Float64Array(4), tmp6 = new Float64Array(6);
  function lying(b, l, a) {
    st.drop += b[0] * standY;
    st.pz += b[1] * k;
    lie(b[2], b[3]);
    st.spine[0] += b[4];
    st.head[0] += b[5];
    st.head[1] += b[6];
    st.neck[1] += 0.4 * b[6];
    for (let i = 0; i < 2; i++) {
      const f = st.foot[i];
      f.z += l[0] * k * (i ? 0.92 : 1.05);
      f.lift = l[1] * k;
      f.pitch = l[2];
      f.curl = 1 - smooth(l[2] / 40);
      f.plant = l[3];
      const ar = st.arm[i];
      ar.out += a[3 * i];
      ar.fwd += a[3 * i + 1];
      ar.elbow += a[3 * i + 2];
    }
  }
  // Knocked down (108 f): a stagger, the knees go, he pitches forward onto his front rolled 35°
  // to his left (down 30; a slung staff stays up off the ground), lies (a dodge rolls out from
  // 48), pushes up onto hands and knees (rise 66) and stands.
  const LIE = [0.815, 0.32, 86, 31, 4, -22, 45];
  const LIE_LEGS = [-0.5, 0.03, 75, 0];
  const LIE_ARMS = [20, 60, 20, 40, 90, 20];
  const kBody = track(7, [0, 0, 0, 0, 0, 0, 0, 0, 4, 0.05, -0.05, -8, 0, -6, -15, 0, 14, 0.32, 0.05, 25, 10, 8, -10, 10, 24, 0.66, 0.22, 62, 28, 10, -20, 30, 30, ...LIE, 34, 0.805, 0.32, 85, 31, 4, -22, 45, 48, ...LIE,
    56, 0.66, 0.24, 80, 18, 6, -20, 20, 66, 0.47, 0.12, 52, 0, 10, -10, 0, 80, 0.25, 0.04, 22, 0, 6, -4, 0, 95, 0.05, 0, 5, 0, 1, 0, 0, 107, 0, 0, 0, 0, 0, 0, 0]);
  const kLegs = track(4, [0, 0, 0, 0, 1, 14, 0, 0, 0, 1, 24, -0.25, 0.02, 40, 0.3, 30, ...LIE_LEGS, 48, ...LIE_LEGS, 56, -0.36, 0.02, 70, 0, 66, -0.28, 0.01, 50, 0.3, 80, -0.08, 0, 20, 1, 95, 0, 0, 0, 1, 107, 0, 0, 0, 1]);
  const kArms = track(6, [0, 0, 0, 0, 0, 0, 0, 4, 20, 20, 30, 20, 20, 30, 14, 15, 50, 30, 20, 40, 30, 24, 25, 100, 40, 30, 90, 40, 30, ...LIE_ARMS, 48, ...LIE_ARMS,
    56, 10, 85, 10, 10, 85, 10, 66, 5, 75, 15, 5, 75, 15, 80, 5, 30, 15, 5, 30, 15, 95, 0, 0, 0, 0, 0, 0, 107, 0, 0, 0, 0, 0, 0]);
  clips.knocked = def("knocked", "knocked", {
    sample(t, pose) {
      stand(st);
      lying(kBody(t, tmp7), kLegs(t, tmp4), kArms(t, tmp6));
      st.act[A.hurt] = 1 - 0.5 * smooth(t / S(48)) - 0.5 * smooth((t - S(66)) / S(30));
      st.act[A.impact] = pulse(t * 60, 28, 30, 32, 40);
      st.act[A.startle] = pulse(t * 60, 0, 3, 6, 14);
      return finish(st, pose);
    },
  });
  // The roll (24 f): from lying, over onto his left side with the knees tucked, up onto a knee
  // and standing.
  const rBody = track(7, [0, ...LIE, 6, 0.8, 0.28, 82, 80, 10, -15, 30, 12, 0.56, 0.15, 58, 40, 12, -10, 10, 18, 0.25, 0.05, 25, 5, 6, -4, 0, 24, 0, 0, 0, 0, 0, 0, 0]);
  const rLegs = track(4, [0, ...LIE_LEGS, 6, -0.18, 0.06, 40, 0, 12, -0.12, 0.02, 30, 0.5, 18, 0, 0, 10, 1, 24, 0, 0, 0, 1]);
  const rArms = track(6, [0, ...LIE_ARMS, 6, 40, 70, 80, 60, 100, 60, 12, 10, 50, 30, 10, 50, 30, 18, 5, 20, 15, 5, 20, 15, 24, 0, 0, 0, 0, 0, 0]);
  clips.roll = def("roll", "roll", {
    sample(t, pose) {
      stand(st);
      lying(rBody(t, tmp7), rLegs(t, tmp4), rArms(t, tmp6));
      st.act[A.hurt] = 0.5 * (1 - smooth(t / S(20)));
      return finish(st, pose);
    },
  });

  // Grabbed (a 0.8 s loop): he twists and shoves at the thing holding him, leaning away.
  const GRAB_FEET = [{ z: -0.08 * k }, { z: 0.1 * k }];
  function grabbedAt(t) {
    const w = (TAU * t) / 0.8, s1 = Math.sin(w), s2 = Math.sin(w + 1.1), s3 = Math.sin(2 * w);
    st.drop += 0.04 * k;
    st.pelvis[1] += 8 * s1;
    st.spine[1] -= 5 * s1;
    st.spine[2] += 4 * s2;
    st.chest[0] -= 6;
    st.head[0] -= 10 + 5 * s3;
    st.head[1] += 10 * s2;
    feet(st, GRAB_FEET, 1);
    for (let i = 0; i < 2; i++) {
      const a = st.arm[i], s = i ? s1 : -s1;
      a.fwd += 55 + 12 * s;
      a.out += 10;
      a.elbow += 45 - 25 * s;
      a.in += 10;
    }
    st.act[A.hurt] = 0.6;
    st.act[A.startle] = 0.4 + 0.2 * s3;
  }
  clips.grabbed = def("grabbed", null, {
    loop: true, duration: 0.8,
    sample(t, pose) {
      stand(st);
      grabbedAt(t);
      return finish(st, pose);
    },
  });
  // A shake (9 f): one hard jolt on top of the struggle (each press of Attack or Dodge).
  clips.shake = def("shake", "shake", {
    snaps: [[0, S(9)]],
    sample(t, pose) {
      const f = t * 60, j = pulse(f, 0, 2, 3, 9);
      stand(st);
      grabbedAt(0);
      st.pelvis[1] += 14 * j;
      st.spine[2] -= 8 * j;
      st.head[0] -= 10 * j;
      for (let i = 0; i < 2; i++) {
        st.arm[i].out += 20 * j;
        st.arm[i].elbow -= 25 * j;
      }
      st.act[A.startle] += 0.4 * j;
      return finish(st, pose);
    },
  });

  // ---- the lamp, the gate --------------------------------------------------------------------------
  // Lighting a lamp (96 f): the staff off the sling in the right hand, the wick end (STAFF's wick,
  // 1.594 m from the foot) dipped in his own flame at the chest (dip 30), raised to the lamp's wick
  // (1.95 m, ahead) and held there (lit 66), the bell snuffed down over it (snuff 84), back on the
  // sling.
  const WICK = 1.594 * k, LAMP_H = 1.95 * k;
  const DIP = { x: -0.1, y: 0.33, z: 0.46, yaw: 186, pitch: -6, slide: 0, wR: 1, wL: 0, hx: 0, hy: 1, hz: 0, hw: 0 };
  const LIT = { x: -0.16, y: 0.35, z: 0.25, yaw: 0, pitch: 44, slide: 0, wR: 1, wL: 0, hx: 0, hy: 0.6, hz: -1, hw: 0 };
  const SNUFF = { x: -0.3, y: 0.6, z: 0.08, yaw: -40, pitch: 50, slide: 0, wR: 1, wL: 0, hx: SL.hx, hy: SL.hy + 0.5, hz: SL.hz, hw: 0 };
  // The draw's way to the band (grab 11) and up out of the loops (18); the stow's way down (96).
  const lampLine = keyed(LINE, GL, [
    ...UP_KEYS,
    [18, slUp(0.22)],
    [30, DIP],
    [40, DIP],
    [60, LIT],
    [72, { ...LIT, y: 0.36 }],
    [84, SNUFF],
    [92, sl()],
    [96, upWay(-0.6, 0.38, 0.04, 1, 1, POLE_UP)],
  ]);
  const lampHold = (wickFromFist) => (WICK - wickFromFist - STAFF.grips.rear) / GAP;
  const lampAct = track(3, [0, 0, 1, 0, 11, 0, 1, 0, 18, 1, 1, 0, 30, 1, lampHold(0.4), 0, 40, 1, lampHold(0.4), 0.4, 52, 1, 0.5, 0.2, 60, 1, 0, 0.7, 72, 1, 0, 0.7, 84, 1, 0.9, 0, 88, 1, 1, 0, 92, 0, 1, 0, 96, 0, 1, 0]);
  const lampBody = keyed(BODY, {}, [[0, {}], [9, { hY: -14, hR: -4 }], [18, { hY: -8 }], [30, { sP: 4, cP: 4, nP: 10, hP: 14 }], [40, { sP: 4, cP: 4, nP: 10, hP: 14 }], [60, { drop: -0.02, sP: -4, cP: -6, nP: -8, hP: -14 }], [72, { drop: -0.02, sP: -4, cP: -6, nP: -8, hP: -14 }], [84, { sY: -4, hY: -8 }], [96, {}]]);
  function lampRaw(f, pose) {
    const t = S(f);
    stand(st);
    lampBody(t, bd);
    addBody(bd);
    lampLine(t, ln);
    holdLine(FR_HIPS, ln);
    lampAct(t, a3);
    st.act[A.draw] = a3[0];
    st.act[A.hold] = a3[1];
    st.act[A.joy] = a3[2];
    return finishGrips(pose);
  }
  // Between these keys the right arm turns in its joints from one held pose to the next at an
  // even pace (the staff, in the fist, swings with it): from over the shoulder to the dip, up to
  // the lamp, the snuff, and back over the shoulder to the loops.
  const LAMP_TURNS = [[18, 30], [40, 60], [72, 84], [84, 92]];
  /** The lamp outside its even turns: the reach to the band, and after the seat (92) the hand starting down. */
  function lampAt(f, pose) {
    lampRaw(f, pose);
    if (f < UP_AT) return reach(pose, LAMP_GRAB, f);
    return f > 92 ? lower(pose, LAMP_SEAT, (f - 92) / 4) : pose;
  }
  clips.lightLamp = def("lightLamp", "lightLamp", {
    lamp: LAMP_H,
    exitArm: EXIT_ARM,
    snaps: [[S(1), S(UP_AT)], [S(18), S(30)], [S(84), S(92)]],
    sample(t, pose) {
      const f = t * 60;
      for (let n = 0; n < LAMP_TURNS.length; n++) {
        const a = LAMP_TURNS[n][0], b = LAMP_TURNS[n][1];
        if (f <= a || f >= b) continue;
        lampRaw(a, HA);
        lampRaw(b, HB);
        lampRaw(f, pose);
        const u = smooth((f - a) / (b - a));
        slerpChain(pose, HA, HB, 1, u);
        return pose;
      }
      return lampAt(f, pose);
    },
  });
  // Lifting a gate (a 1 s loop): squatting, both hands under the latch bar (1.0 m), heaving.
  const BAR = 1.0 * k;
  const LIFT_FEET = [{ x: 1.6 * rig.hipX, z: 0.04 * k }, { x: 1.6 * rig.hipX, z: -0.06 * k }], LIFT_POLE_R = [-0.6, -0.8, 0], LIFT_POLE_L = [0.6, -0.8, 0];
  clips.lift = def("lift", null, {
    loop: true, duration: 1,
    sample(t, pose) {
      const h = Math.sin((TAU * t) / 1);
      stand(st);
      st.drop += (0.12 + 0.03 * h) * k;
      st.spine[0] += 10;
      st.chest[0] += 4 + 2 * h;
      st.head[0] -= 6;
      feet(st, LIFT_FEET, 1);
      st.kneeOut[0] += 10;
      st.kneeOut[1] += 10;
      hold(FR_ROOT, -0.16, (BAR - 0.015 * h * k) / k, 0.34, 90, 0, 1, 1, GAP - 0.32, 0, -1, 0, 1, LIFT_POLE_R, LIFT_POLE_L);
      st.act[A.squat] = 0.4 + 0.1 * h;
      return finishGrips(pose);
    },
  });

  // ---- the heap and the relight ----------------------------------------------------------------
  // The heap (84 f): the blow (out 6: his lights go out), the skull pops off and drops back, the
  // bones fold into a heap of sticks and straw (folded 60), the hat on top. The relight (72 f) is
  // the heap backward: a tongue of flame leaps in (leap 12), and he is whole again (60).
  const hBody = track(7, [0, 0, 0, 0, 0, 0, 0, 0, 6, 0.04, -0.03, -6, 0, -8, -12, 0, 20, 0.3, 0.02, 14, 4, 20, 20, 10, 40, 0.62, 0.06, 34, 8, 40, 30, 14, 60, 0.77, 0.08, 44, 10, 52, 34, 16, 84, 0.77, 0.08, 44, 10, 52, 34, 16]);
  const hLegs = track(4, [0, 0, 0, 0, 1, 20, 0.03, 0, 10, 0.6, 40, 0.12, 0.02, 30, 0, 60, 0.16, 0.03, 40, 0, 84, 0.16, 0.03, 40, 0]);
  const hArms = track(6, [0, 0, 0, 0, 0, 0, 0, 6, 15, 20, 20, 15, 20, 20, 30, -5, 30, 60, -5, 25, 70, 60, -10, 40, 110, -10, 45, 115, 84, -10, 40, 110, -10, 45, 115]);
  function heapAt(f) {
    const t = S(f);
    stand(st);
    lying(hBody(t, tmp7), hLegs(t, tmp4), hArms(t, tmp6));
    st.kneeOut[0] += 30 * smooth((f - 10) / 40);
    st.kneeOut[1] += 24 * smooth((f - 10) / 40);
    // The skull pops off the neck and drops back onto the heap.
    st.headUp += 0.12 * k * pulse(f, 6, 14, 22, 40);
    st.head[1] += 200 * smooth((f - 8) / 26);
    st.head[2] += 20 * pulse(f, 8, 20, 30, 44);
  }
  clips.heap = def("heap", "heap", {
    sample(t, pose) {
      const f = t * 60;
      heapAt(f);
      st.act[A.dark] = smooth(f / 6);
      st.act[A.hurt] = 1 - 0.4 * smooth((f - 30) / 30);
      st.act[A.impact] = pulse(f, 54, 58, 60, 68);
      st.act[A.draw] = 2;
      return finish(st, pose);
    },
  });
  const RELIGHT = [[0, 84], [12, 60], [60, 6], [72, 0]];
  clips.relight = def("relight", "relight", {
    sample(t, pose) {
      const f = t * 60;
      heapAt(warp(f, RELIGHT));
      st.act[A.dark] = 1 - smooth((f - 12) / 48);
      st.act[A.rise] = smooth((f - 12) / 20) * (1 - smooth((f - 56) / 14));
      return finish(st, pose);
    },
  });

  // ---- the signature: Stand Post into Strike a Light ---------------------------------------------
  // The moves above in a row, in place (the hips do the sim's rising): plant, climb, hook, a held
  // beat on the post, Strike a Light, stow. The gallery calls it "strike" (its title).
  const SIG = [["plant", 39], ["climb", 33], ["hook", 15], ["posted", 75], ["postStrike", 66], ["stow", 36]];
  const SIG_AT = [];
  {
    let at = 0;
    for (const [name, n] of SIG) {
      SIG_AT.push(at);
      at += n;
    }
    SIG_AT.push(at);
  }
  const SIG_TOTAL = SIG_AT[SIG_AT.length - 1];
  // Its snaps are its parts' (each moved to where the part starts).
  const SIG_SNAPS = [];
  SIG.forEach(([name], i) => {
    for (const [a, b] of clips[name].snaps || []) SIG_SNAPS.push([a + S(SIG_AT[i]), b + S(SIG_AT[i])]);
  });
  // It replaces the built-in signature only for a profile that names it ("strike"); a profile with
  // moves that names a built-in one (the hat doff) keeps that.
  if (profile?.signature === "strike") clips.signature = def("signature", null, {
    duration: S(SIG_TOTAL), move: "strike", reach: 0.6, snaps: SIG_SNAPS,
    marks: { peak: S(SIG_AT[4] + HF.postStrike.marks.burst) },
    sample(t, pose) {
      const f = clamp(t * 60, 0, SIG_TOTAL);
      let i = 0;
      while (i < SIG.length - 1 && f >= SIG_AT[i + 1]) i++;
      const name = SIG[i][0], g_ = f - SIG_AT[i];
      selfRise = true;
      if (name === "posted") swayW = Math.sin((Math.PI * g_) / SIG[i][1]);
      raw[name](S(g_), pose);
      selfRise = false;
      swayW = 1;
      return pose;
    },
  });

  // ---- baked: each clip sampled once a frame at build time, its arms cleaned of pops -------------
  // A hand that changes how it holds the staff, an elbow that turns over as the hand passes the
  // shoulder: the reach's solution can jump in a frame where the keys do not. Each clip (not the
  // loops) is sampled at every frame once, and wherever an arm bone turns more than ARM_TURN (or
  // twists more than ARM_TWIST) in a frame outside the clip's snaps, those frames' arm bones are
  // eased toward their neighbours' until none does: the pop spreads over the frames around it. The
  // first and last frames stay as keyed (the guard, the standing posture). Sampling then slerps
  // between the baked frames (allocation-free, and no reach solved per frame).
  const raw = {};
  const ARM_TURN = 13.5 * DEG, ARM_TWIST = 7.2 * DEG, SPREAD_MAX = 30;
  // Each measured bone's own axis (the hand's along the forearm), as arms.test measures them.
  const AXES = CHAINS.map((ch) => [ch[2], ch[3], ch[3]].map((i) => vnorm([0, 0, 0], rig.off[i])));
  const bq = [[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]], cq2 = [[0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, 1]], dq = [0, 0, 0, 1];
  function armRots(p, side, out) {
    const ch = CHAINS[side];
    qmul(out[0], p.q[ch[0]], p.q[ch[1]]);
    qmul(out[1], out[0], p.q[ch[2]]);
    qmul(out[2], out[1], p.q[ch[3]]);
  }
  /** Whether arm `side` pops between frames a and b. */
  function pops(a, b, side) {
    armRots(a, side, bq);
    armRots(b, side, cq2);
    for (let j = 0; j < 3; j++) {
      if (qangle(bq[j], cq2[j]) > ARM_TURN) return true;
      qmulInv(dq, bq[j], cq2[j]);
      const ax = AXES[side][j];
      let tw = Math.abs(2 * Math.atan2(dq[0] * ax[0] + dq[1] * ax[1] + dq[2] * ax[2], dq[3]));
      if (tw > Math.PI) tw = TAU - tw;
      if (tw > ARM_TWIST) return true;
    }
    return false;
  }
  function bakeClip(c) {
    const n = Math.max(1, Math.round(c.duration * 60)), dt = c.duration / n, F = [];
    for (let i = 0; i <= n; i++) {
      const p = newPose();
      raw[c.name](i * dt, p);
      F.push(p);
    }
    const snapped = (i) => c.snaps.some(([a, b]) => i * dt >= a - 1e-9 && i * dt <= b + 1e-9);
    // Each pop: the arm's bones slerped at an even rate across a window around it, widened a frame
    // each side until no frame in it pops (the window's ends as sampled).
    const orig = F.map((p) => CHAINS.map((ch) => ch.map((b) => p.q[b].slice())));
    const spread = (side, a, b) => {
      const ch = CHAINS[side];
      for (let i = a + 1; i < b; i++) for (let j = 0; j < 4; j++) qslerp(F[i].q[ch[j]], orig[a][side][j], orig[b][side][j], (i - a) / (b - a));
    };
    const restore = (side, a, b) => {
      const ch = CHAINS[side];
      for (let i = a + 1; i < b; i++) for (let j = 0; j < 4; j++) {
        const q = F[i].q[ch[j]], o = orig[i][side][j];
        q[0] = o[0]; q[1] = o[1]; q[2] = o[2]; q[3] = o[3];
      }
    };
    for (let side = 0; side < 2; side++) {
      for (let i = 1; i <= n; i++) {
        if (snapped(i) || !pops(F[i - 1], F[i], side)) continue;
        let a = i - 1, b = i, ok = false;
        // The window never reaches into a snap (its frames are as authored: contacts, catches).
        const canA = () => a > 0 && !snapped(a - 1), canB = () => b < n && !snapped(b + 1);
        while (!ok && (canA() || canB()) && b - a < SPREAD_MAX) {
          if (canA() && (b - i >= i - 1 - a || !canB())) a--;
          else b++;
          spread(side, a, b);
          ok = true;
          for (let m = a + 1; m <= b && ok; m++) if (!snapped(m) && pops(F[m - 1], F[m], side)) ok = false;
          if (!ok) restore(side, a, b);
        }
        if (ok) {
          // The spread frames are the new originals (a later window may take them in).
          for (let m = a + 1; m < b; m++) for (let j = 0; j < 4; j++) orig[m][side][j] = F[m].q[CHAINS[side][j]].slice();
          i = b;
        }
      }
    }
    c.frames = n;
    if (!CARRIED.has(c.name)) {
      c.sample = (t, pose) => {
        const u = clamp(t / dt, 0, n), i = Math.min(n - 1, Math.floor(u));
        return mixPose(pose, F[i], F[i + 1], u - i);
      };
      return;
    }
    // A clip a carry layer lies over is sampled live (the layers act on the puppet as it is
    // finished), then its arms are turned to the cleaned ones, except by the share a layer that
    // holds the staff in both hands has taken them over (its grip, over the clip's own).
    const rawSample = raw[c.name];
    c.sample = (t, pose) => {
      rawSample(t, pose);
      const u = clamp(t / dt, 0, n), i = Math.min(n - 1, Math.floor(u)), f = u - i;
      const own = clamp01(1 - (pose.act[A.grip] - lerp(F[i].act[A.grip], F[i + 1].act[A.grip], f)));
      if (own <= 0) return pose;
      for (let side = 0; side < 2; side++) for (let j = 0; j < 4; j++) {
        const b = CHAINS[side][j];
        qslerp(bakeQ, F[i].q[b], F[i + 1].q[b], f);
        qslerp(pose.q[b], pose.q[b], bakeQ, own);
      }
      return pose;
    };
  }
  const bakeQ = [0, 0, 0, 1];
  // The clips some carry layer of the profile lies over (they stay live; see bakeClip).
  const CARRIED = new Set();
  for (const spec of Object.values(profile?.carry || {})) if (spec?.over) for (const n of [].concat(spec.over)) CARRIED.add(n);
  /** out = a toward b by t (slerp per bone, lerp for the rest). */
  function mixPose(out, a, b, t) {
    for (let i = 0; i < a.q.length; i++) qslerp(out.q[i], a.q[i], b.q[i], t);
    for (let k = 0; k < 3; k++) out.hips[k] = lerp(a.hips[k], b.hips[k], t);
    for (let k = 0; k < a.act.length; k++) out.act[k] = lerp(a.act[k], b.act[k], t);
    out.jaw = lerp(a.jaw, b.jaw, t);
    out.grow = lerp(a.grow, b.grow, t);
    out.headUp = lerp(a.headUp, b.headUp, t);
    for (let i = 0; i < 2; i++) {
      out.via[i] = lerp(a.via[i], b.via[i], t);
      vset(out.viaAt[i], a.viaAt[i][0], a.viaAt[i][1], a.viaAt[i][2]);
      vset(out.viaPole[i], a.viaPole[i][0], a.viaPole[i][1], a.viaPole[i][2]);
    }
    return out;
  }
  // The reach's and the seats' poses (the clips' own, sampled once now that every line is keyed,
  // before the clips are baked from them).
  drawRaw(UP_AT, DRAW_GRAB);
  plantRaw(UP_AT, PLANT_GRAB);
  lampRaw(UP_AT, LAMP_GRAB);
  lampRaw(92, LAMP_SEAT);
  dropAt(50, DROP_SEAT, 0);
  clips.dropDrawn.sample(S(21), DD_LAND);
  clips.dropDrawn.sample(S(28), DD_BACK);
  for (const [name, c] of Object.entries(clips)) raw[name] = c.sample;
  for (const c of Object.values(clips)) if (!c.loop) bakeClip(c);
  return clips;
}
