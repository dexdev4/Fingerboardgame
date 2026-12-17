// The Unburied's animation (contract §3.3): the zombies' profile overrides (`UNDEAD`, merged over
// the base profile in profiles.js, one per enemy: laidout, thresher, gleaner) and their clips
// (`undeadClips`), which clips.js makes when a profile has `undead`. A clip of the same name as a
// built-in one replaces it: their own idle, walk (= shamble), run (= lurch) and fall (the
// knockdown, not an airborne loop).
//
// Timings come from play/frames.js (FOE_FRAMES: every attack is telegraph + active (+ second) +
// recovery long, with marks at each phase) and the gaits' ground speeds from play/foes.js (FOES:
// the shamble at `speed.patrol`, the lurch at `speed.chase`; the step length is worked out from
// the rig so the planted feet stand still at exactly that speed).
//
// How the clips are built:
//   - Standing clips start from the profile's posture (kit.stand) and lay offsets on it, pose to
//     pose: angle specs blended in by eased weights (kit.arm, kit.feet) and keyed curves.
//   - The Gleaner goes on all fours: its hands are IK targets on the floor (root space), planted
//     the way the feet are, so a gait's planted hand slides back under it at the ground speed.
//   - Floor clips (fall, down, getUp, sleep, wake, collapse, climb) are keyed in the world: a
//     "floor state" gives the hips' position, the trunk's tilt (pitch about the hips: −90 lies on
//     the back), the ankles' and the planted hands' world points. The puppet is solved upright
//     with those points turned back by the tilt, then the whole pose is turned about the hips
//     (every bone below the hips is local, so the body turns as one) and set down so its lowest
//     part rests on the floor. Rising sits up, draws the feet in and stands: never a stiff plank
//     swung upright.
//   - The jaw opens wide only after the head tips back (the bible's rule, which the acting layer
//     enforces with the model's `jaw.headBackFirst`): each gape is keyed to start once the head
//     is back, and its act channel `gape` asks for the full drop.
//
// Nothing a clip does per sample allocates. Everything here is pure (no three.js).

import { FOE_FRAMES, FOE_TIMERS } from "../play/frames.js";
import { FOES } from "../play/foes.js";
import { DEG, TAU, clamp, clamp01, frac, hermite, keyed, lerp, pulse, qmul, qrot, qrotInv, qx, qypr, smooth, vset } from "./quat.js";

/** The variants (undead.variant): FOES keys. */
const VARIANTS = ["laidout", "thresher", "gleaner"];

// ---- Profiles -----------------------------------------------------------------------------------

/** The cloth tails (U3): the Laid-Out's heavy shroud tail at the back of the hips, the Gleaner's light scarf tails at the nape. */
const CLOTH = [
  { match: "hem|shroud", stiffness: 5.5, damping: 0.6, drag: 0.15, gravity: 0.4, limit: 40, dir: [0, -1, -0.1] },
  { match: "scarf", stiffness: 14, damping: 0.32, drag: 0.26, gravity: 0.22, limit: 62, dir: [0, -0.8, -0.6] },
];
/** Springs: the jaw (degrees at jaw 1: rest + this reaches the model's `open`) and the cloth. */
const springs = (jaw) => [{ match: "jaw", jaw }, ...CLOTH];

/**
 * The gaits (merged over the profile's walk). `step` is worked out per rig from the foe's speed
 * (see shamble/lurch below); the value here is the real model's, for the profile's own walk.
 */
const GAITS = {
  laidout: {
    // Stiff knees, the toes dragging, rocking over each foot like a stood-up board.
    shamble: {
      period: 2.2, step: 0.672, duty: 0.66, strike: 3, toeOff: 16, swingPitch: 30, lift: 0.006, liftPeak: 0.5, circ: 0.05,
      stance: 0.7, toeOut: 4, kneeOut: 0, back: 0, drop: 0.004, bounce: 0, down: 0.08, asym: 0.25, sway: 0.03, yaw: 4, roll: 0,
      rock: 3.5, lean: 1, twist: 2, nod: 1, surge: 0.004,
      arms: { swing: 5, back: 1, out: 0, outSwing: 1, elbow: 0, flex: 2, lag: 0.16, drag: 0.1, flop: 5, shoulder: 0.3, bounce: 1, hang: 1, pose: { out: 5, fwd: -3, elbow: 3, in: 0 } },
      head: { steady: 0.3, nod: 2, lag: 0.12, wobble: 3 },
    },
    // The chase: a limping lurch, pitched forward, the arms reaching unevenly ahead and low.
    lurch: {
      period: 0.72, step: 0.64, duty: 0.58, flight: 0, strike: 5, toeOff: 30, swingPitch: 22, lift: 0.04, liftPeak: 0.45, circ: 0.035,
      stance: 0.7, toeOut: 4, kneeOut: 0, back: 0.04, drop: 0.015, bounce: 0.006, down: 0.06, asym: 0.4, sway: 0.03, yaw: 6, roll: 2,
      rock: 3, lean: 14, twist: 4, nod: 3, surge: 0.01,
      arms: { swing: 7, back: 1, out: 0, outSwing: 2, elbow: 0, flex: 6, lag: 0.12, drag: 0.1, flop: 10, shoulder: 0.3, bounce: 3, hang: 0.9, pose: { out: 9, fwd: 14, elbow: 10, in: 12 } },
      head: { steady: 0.4, nod: 3, lag: 0.1, wobble: 4 },
    },
  },
  thresher: {
    // Rolling from one bowed leg to the other, the fists swinging off the hips.
    shamble: {
      period: 2.4, step: 0.83, duty: 0.64, strike: 8, toeOff: 28, swingPitch: 18, lift: 0.05, liftPeak: 0.45, circ: 0.06,
      stance: 1.2, toeOut: 16, kneeOut: 12, back: 0.02, drop: 0.07, bounce: 0.01, down: 0.08, asym: 0.15, sway: 0.07, yaw: 9, roll: 1,
      rock: 6, lean: 6, twist: 8, nod: 2, surge: 0.008,
      arms: { swing: 12, back: 1, out: 4, outSwing: 4, elbow: 0, flex: 10, lag: 0.12, drag: 0.1, flop: 6, shoulder: 0.4, bounce: 3, hang: 0.9 },
      head: { steady: 0.6, nod: 2, lag: 0.1, wobble: 1 },
    },
    // A head-down charge, the mallet fists low and pumping.
    lurch: {
      period: 0.84, step: 0.84, duty: 0.52, flight: 0, strike: 6, toeOff: 38, swingPitch: 24, lift: 0.08, liftPeak: 0.42, circ: 0.05,
      stance: 1.1, toeOut: 14, kneeOut: 12, back: 0.05, drop: 0.09, bounce: 0.01, down: 0.1, asym: 0.2, sway: 0.05, yaw: 10, roll: 2,
      rock: 5, lean: 18, twist: 12, nod: 3, surge: 0.012,
      arms: { swing: 22, back: 1.1, out: 6, outSwing: 4, elbow: 0, flex: 14, lag: 0.08, drag: 0.08, flop: 6, shoulder: 0.4, bounce: 4, hang: 0.8, pose: { out: 20, fwd: 14, elbow: 54, in: 30 } },
      head: { steady: 0.7, nod: 3, lag: 0.08, wobble: 1 },
    },
  },
  gleaner: {
    // The prowl: on hands and feet (the hands are planted below), a lateral walk.
    shamble: {
      period: 1.4, step: 0.675, duty: 0.7, strike: 2, toeOff: 30, swingPitch: 20, lift: 0.06, liftPeak: 0.45, circ: 0.02,
      stance: 1.25, toeOut: 12, kneeOut: 6, back: 0.02, drop: 0.36, bounce: 0, down: 0.1, asym: 0.1, sway: 0.025, yaw: 5, roll: 2,
      rock: 0, lean: 0, twist: 8, nod: 2, surge: 0.008,
      arms: { swing: 0, back: 1, out: 0, outSwing: 0, elbow: 0, flex: 0, lag: 0, drag: 0, flop: 0, shoulder: 0.2, bounce: 2, hang: 0, pose: { out: 14, fwd: 80, elbow: 20, in: 0 } },
      head: { steady: 0.8, nod: 2, lag: 0.1, wobble: 1 },
    },
    // The gallop: hands and feet in diagonal pairs, the back flexing, low and fast.
    lurch: {
      period: 0.6, step: 0.94, duty: 0.42, flight: 0.03, strike: 0, toeOff: 40, swingPitch: 30, lift: 0.12, liftPeak: 0.4, circ: 0.02,
      stance: 1.2, toeOut: 10, kneeOut: 6, back: 0.06, drop: 0.38, bounce: 0, down: 0.15, asym: 0.08, sway: 0.02, yaw: 6, roll: 2,
      rock: 0, lean: 2, twist: 10, nod: 3, surge: 0.012,
      arms: { swing: 0, back: 1, out: 0, outSwing: 0, elbow: 0, flex: 0, lag: 0, drag: 0, flop: 0, shoulder: 0.3, bounce: 3, hang: 0, pose: { out: 14, fwd: 80, elbow: 18, in: 0 } },
      head: { steady: 0.85, nod: 3, lag: 0.08, wobble: 1 },
    },
  },
};

/**
 * Profile overrides per enemy key (each merged over profiles.js BASE; arrays replace, objects
 * merge). `undead.variant` picks the clip set below.
 * @type {Object<string, object>}
 */
export const UNDEAD = {
  laidout: {
    tempo: 0.85,
    // The plank: stiff and upright, the arms hanging dead straight with the palms turned back.
    posture: {
      pelvis: -1, spine: -1, chest: -2, neck: 4, head: -1, tilt: 5, turn: 0, shrug: 3, slump: 4, crouch: 0.004,
      stance: 0.75, toeOut: 5, kneeOut: 0, lead: 0, arms: { out: 5, fwd: -3, elbow: 3, in: 0, hang: 1 }, hand: [80, 0, -3],
    },
    body: { width: 0.85, depth: 0.55, forward: 0 },
    walk: GAITS.laidout.shamble,
    run: GAITS.laidout.lurch,
    springs: springs(64),
    undead: { variant: "laidout" },
  },
  thresher: {
    tempo: 0.75,
    // The wedge: the chest forward over bowed knees turned out, the head low, the fists off the hips.
    posture: {
      pelvis: 4, spine: 8, chest: 8, neck: -2, head: -10, tilt: -3, turn: 0, shrug: 8, slump: 12, crouch: 0.06,
      stance: 1.25, toeOut: 16, kneeOut: 12, lead: 0.02, arms: { out: 16, fwd: 6, elbow: 22, in: 30, hang: 0.9 }, hand: [10, 0, -30],
    },
    body: { width: 1.05, depth: 0.95, forward: 0.15 },
    walk: GAITS.thresher.shamble,
    run: GAITS.thresher.lurch,
    springs: springs(63),
    undead: { variant: "thresher" },
  },
  gleaner: {
    tempo: 1.1,
    // The arch: doubled over at the hips, low on bent legs, the long arms as forelegs (the hands
    // are planted by the clips), the head lifted to look ahead.
    posture: {
      pelvis: 66, spine: 18, chest: 2, neck: -40, head: -34, tilt: 6, turn: 0, shrug: 6, slump: 8, crouch: 0.36,
      stance: 1.25, toeOut: 12, kneeOut: 6, lead: 0, arms: { out: 14, fwd: 80, elbow: 20, in: 0, hang: 0 }, hand: [0, 0, -40],
    },
    body: { width: 1.0, depth: 0.8, forward: 0 },
    walk: GAITS.gleaner.shamble,
    run: GAITS.gleaner.lurch,
    springs: springs(62),
    undead: { variant: "gleaner" },
  },
};

// ---- The clips ------------------------------------------------------------------------------------

/** Parent of each of the 22 rig bones (by name; the same tree as clips.js). */
const parentName = (n) => {
  if (n === "Hips") return null;
  if (n === "Spine" || /UpLeg$/.test(n)) return "Hips";
  if (n === "Spine1") return "Spine";
  if (n === "Spine2") return "Spine1";
  if (n === "Neck" || /Shoulder$/.test(n)) return "Spine2";
  if (n === "Head") return "Neck";
  const side = n.startsWith("Left") ? "Left" : "Right", part = n.slice(side.length);
  return side + { Arm: "Shoulder", ForeArm: "Arm", Hand: "ForeArm", Leg: "UpLeg", Foot: "Leg", ToeBase: "Foot" }[part];
};

/** Frame keys [f0, v0, f1, v1, ...] → seconds keys for `keyed`. */
const K = (...kv) => kv.map((v, i) => (i % 2 ? v : v / 60));

/**
 * The zombies' clips for a profile with `undead` ({ variant }: laidout, the default, thresher or
 * gleaner): idle, shamble and walk, lurch and run, suspicious, search, sniff, groan, the
 * variant's two attacks and the drag, grabHold, flinch, stagger, blind, fall, down, getUp,
 * collapse, sleep, wake, climb (and the Gleaner's gnaw).
 * @param {object} kit the clip kit (clips.js makeClips)
 * @param {object} profile the profile being built (its `undead` holds the options)
 * @returns {Object<string, object>} clip definitions by name
 */
export function undeadClips(kit, profile) {
  const { B, A, BONES, rig, st, L, stand, finish, arm, feet } = kit;
  const variant = VARIANTS.indexOf(profile.undead?.variant) >= 0 ? profile.undead.variant : "laidout";
  const F = FOE_FRAMES[variant], foe = FOES[variant], pos = profile.posture;
  const quad = variant === "gleaner", heavy = variant === "thresher";
  const Y0 = rig.standY, sh = rig.shoulderHalf;
  const clips = {};
  const add = (def) => (clips[def.name] = def);
  const sec = (f) => f / 60;

  // ---- scratch and helpers ----
  const Qh = [0, 0, 0, 1], Rq = [0, 0, 0, 1], vA = [0, 0, 0], vB = [0, 0, 0], vC = [0, 0, 0];
  /** Height of a flat hand's middle above the floor. */
  const HAND_H = 0.03;
  /** The hips' height the puppet will solve for st (no foot pulls it down). */
  const hipsY = () => Y0 + L * Math.max(0, st.grow) - st.drop;
  /** A root-space point into the hips' frame (from the hips joint) of the pose st describes, tipped by phi (deg) about the hips and moved to (hx, hy, hz). */
  function toHips(out, x, y, z, phi, hx, hy, hz, dir) {
    if (dir) vset(out, x, y, z);
    else vset(out, x - hx, y - hy, z - hz);
    if (phi) {
      qx(Rq, -phi * DEG);
      qrot(out, Rq, out);
    }
    qypr(Qh, st.pelvis[1] * DEG, st.pelvis[0] * DEG, st.pelvis[2] * DEG);
    return qrotInv(out, Qh, out);
  }
  /**
   * Hand i (0 left) to a root-space point by w, the elbow pointing out and back (a foreleg's,
   * `back` 1) or out and down (0); phi/hx/hy/hz as toHips (default: upright, where st puts the hips).
   */
  function handAt(i, w, x, y, z, back = 1, phi = 0, hx = st.px, hy = hipsY(), hz = st.pz) {
    if (!(w > 0)) return;
    toHips(vA, x, y, z, phi, hx, hy, hz, false);
    toHips(vB, (i ? -0.55 : 0.55), -1 + back, -back, phi, 0, 0, 0, true);
    kit.reachHips(st, i, w, vA[0], vA[1], vA[2], vB);
  }

  // The Gleaner's hands at rest: planted ahead of the shoulders, a little wider.
  const HX = 0.24, HZ = 0.56;
  /** Both hands planted at their rest spots by w (Gleaner). */
  function plantHands(w, dz = 0) {
    handAt(0, w, HX, HAND_H, HZ + dz);
    handAt(1, w, -HX, HAND_H, HZ + dz);
    for (let i = 0; i < 2; i++) st.arm[i].hand[2] = lerp(st.arm[i].hand[2], -62, w);
  }

  // A tiny FK (no allocation) to find the lowest part of a pose: the joints less a radius each,
  // the crown, the heels and the toe tips.
  const N = BONES.length, PAR = BONES.map((n) => (parentName(n) ? B[parentName(n)] : -1));
  const fkP = BONES.map(() => [0, 0, 0]), fkR = BONES.map(() => [0, 0, 0, 1]);
  const trunkR = { laidout: 0.085, thresher: 0.15, gleaner: 0.11 }[variant];
  const RAD = new Float64Array(N);
  for (let i = 0; i < N; i++) {
    const n = BONES[i];
    RAD[i] = /^(Hips|Spine|Spine1|Spine2)$/.test(n) ? trunkR : n === "Head" ? 0.085 : n === "Neck" ? 0.045 : /Shoulder$/.test(n) ? 0.06
      : /Arm$/.test(n) ? rig.armRadius : /ForeArm$/.test(n) ? rig.armRadius * 0.8 : /Hand$/.test(n) ? 0.025
      : /UpLeg$/.test(n) ? 0.08 : /Leg$/.test(n) ? 0.05 : /Foot$/.test(n) ? rig.ankleH * 0.7 : rig.toeH;
  }
  function lowest(pose) {
    let low = Infinity;
    for (let i = 0; i < N; i++) {
      const p = PAR[i];
      if (p < 0) {
        vset(fkP[i], pose.hips[0], pose.hips[1], pose.hips[2]);
        const q = pose.q[i];
        fkR[i][0] = q[0]; fkR[i][1] = q[1]; fkR[i][2] = q[2]; fkR[i][3] = q[3];
      } else {
        qrot(vA, fkR[p], rig.off[i]);
        vset(fkP[i], fkP[p][0] + vA[0], fkP[p][1] + vA[1], fkP[p][2] + vA[2]);
        qmul(fkR[i], fkR[p], pose.q[i]);
      }
      const y = fkP[i][1] - RAD[i];
      if (y < low) low = y;
    }
    // The crown, then each foot's heel and toe tip.
    qrot(vA, fkR[B.Head], vset(vB, 0, rig.crown * 0.85, 0));
    low = Math.min(low, fkP[B.Head][1] + vA[1] - 0.07);
    for (let s = 0; s < 2; s++) {
      const foot = s ? B.RightFoot : B.LeftFoot;
      qrot(vA, fkR[foot], vset(vB, 0, -rig.ankleH, -rig.heelBack));
      low = Math.min(low, fkP[foot][1] + vA[1]);
      qrot(vA, fkR[foot + 1], vset(vB, 0, -rig.toeH, rig.toeLen));
      low = Math.min(low, fkP[foot + 1][1] + vA[1]);
    }
    return low;
  }
  /** Keep the pose above the floor; with `down` (0..1) also bring it down onto the floor. */
  function settle(pose, down) {
    const d = 0.004 - lowest(pose);
    pose.hips[1] += d > 0 ? d : d * down;
  }

  // ---- floor states: the body keyed in the world (see the top of the file) ----
  const S = { phi: 0, hx: 1, hy: 2, hz: 3, pel: 4, spi: 7, che: 10, nec: 11, hea: 14, foot: 17, arm: 29, hand: 43, jaw: 51, ko: 52, down: 53, n: 54 };
  const FOOT_N = 6, ARM_N = 7, HAND_N = 4;
  /**
   * A floor state from a spec (missing parts from the posture standing): { phi, hips: [x, y, z],
   * pelvis, spine, chest, neck, head ([pitch, yaw, roll] / pitch), feet: [[x, y, z, pitch, yaw,
   * curl] ×2] (world ankles; pitch in the world: − toes up), arms: [{ out, fwd, elbow, in, hang,
   * curl, twist } ×2] (hang 0 = with the chest), hands: [[w, x, y, z] ×2] (world plants), jaw,
   * kneeOut, down (0..1: settle onto the floor) }.
   */
  function state(spec = {}) {
    const s = new Float64Array(S.n);
    const v3 = (o, v, d) => {
      const a = v === undefined ? d : typeof v === "number" ? [v, 0, 0] : v;
      s[o] = a[0]; s[o + 1] = a[1] || 0; s[o + 2] = a[2] || 0;
    };
    s[S.phi] = spec.phi || 0;
    const h = spec.hips || [0, Y0 - pos.crouch * L, 0];
    s[S.hx] = h[0]; s[S.hy] = h[1]; s[S.hz] = h[2];
    v3(S.pel, spec.pelvis, [pos.pelvis, 0, 0]);
    v3(S.spi, spec.spine, [pos.spine, 0, 0]);
    s[S.che] = spec.chest ?? pos.chest;
    v3(S.nec, spec.neck, [pos.neck, pos.turn * 0.4, pos.tilt * 0.4]);
    v3(S.hea, spec.head, [pos.head, pos.turn * 0.6, pos.tilt * 0.6]);
    for (let i = 0; i < 2; i++) {
      const sg = i ? -1 : 1, f = spec.feet?.[i];
      const o = S.foot + i * FOOT_N;
      const d = [sg * pos.stance * rig.hipX, rig.ankleH, sg * pos.lead * L * 0.5, 0, pos.toeOut, 1];
      for (let k = 0; k < FOOT_N; k++) s[o + k] = f && f[k] !== undefined ? (k === 0 ? sg * f[k] : f[k]) : d[k];
      const a = spec.arms?.[i] || {}, oa = S.arm + i * ARM_N;
      s[oa] = a.out ?? pos.arms.out; s[oa + 1] = a.fwd ?? pos.arms.fwd; s[oa + 2] = a.elbow ?? pos.arms.elbow; s[oa + 3] = a.in ?? pos.arms.in;
      s[oa + 4] = a.hang ?? pos.arms.hang; s[oa + 5] = a.curl ?? pos.hand[2]; s[oa + 6] = a.twist ?? pos.hand[0];
      const p = spec.hands?.[i], oh = S.hand + i * HAND_N;
      if (p) {
        s[oh] = p[0]; s[oh + 1] = sg * p[1]; s[oh + 2] = p[2]; s[oh + 3] = p[3];
      }
    }
    s[S.jaw] = spec.jaw || 0;
    s[S.ko] = spec.kneeOut ?? pos.kneeOut;
    s[S.down] = spec.down || 0;
    return s;
  }
  /** A sequence of floor states: [frame, state, ease?] … → (t, out) fills out (eased between keys; holds the ends). */
  function timeline(keys) {
    const ts = keys.map((k) => k[0] / 60), ss = keys.map((k) => k[1]), es = keys.map((k) => k[2] || smooth);
    return (t, out) => {
      let i = 0;
      while (i < ts.length - 2 && t >= ts[i + 1]) i++;
      const a = ss[i], b = ss[Math.min(i + 1, ss.length - 1)];
      const u = ts.length < 2 ? 0 : es[i + 1 < es.length ? i + 1 : i]((t - ts[i]) / Math.max(1e-6, ts[i + 1] - ts[i]));
      for (let k = 0; k < S.n; k++) out[k] = a[k] + (b[k] - a[k]) * u;
      return out;
    };
  }
  const cur = new Float64Array(S.n);
  /**
   * Where the ankle stands for a foot spec (placeFoot's roll over the heel or the ball, and its
   * floor check), as [forward, up] into `out`.
   */
  function ankleOff(pitch, curl, out) {
    const a = pitch * DEG, sa = Math.sin(a), ca = Math.cos(a);
    let fwd, up;
    if (a < 0) {
      up = rig.ankleH * ca - rig.heelBack * sa;
      fwd = -rig.heelBack + rig.ankleH * sa + rig.heelBack * ca;
    } else {
      const h = rig.ankleH - rig.toeH;
      up = rig.toeH + h * ca + rig.ball * sa;
      fwd = rig.ball + h * sa - rig.ball * ca;
    }
    const tc = Math.max(a, 0) * clamp01(curl);
    const st_ = Math.sin(a - tc), ct_ = Math.cos(a - tc);
    const jointY = -(rig.ankleH - rig.toeH) * ca - rig.ball * sa;
    const low = Math.min(-rig.ankleH * ca + rig.heelBack * sa, jointY - rig.toeH * ct_, jointY - rig.toeH * ct_ - rig.toeLen * st_);
    if (up + low < 0) up = -low;
    out[0] = fwd;
    out[1] = up;
    return out;
  }
  /** Fill st from a floor state (from the standing posture). Call `place` after finish. */
  function apply(s) {
    stand(st);
    st.px = 0; st.pz = 0; st.drop = 0;
    const phi = s[S.phi], hx = s[S.hx], hy = s[S.hy], hz = s[S.hz];
    vset(st.pelvis, s[S.pel], s[S.pel + 1], s[S.pel + 2]);
    vset(st.spine, s[S.spi], s[S.spi + 1], s[S.spi + 2]);
    st.chest[0] = s[S.che]; st.chest[1] = 0; st.chest[2] = 0;
    vset(st.neck, s[S.nec], s[S.nec + 1], s[S.nec + 2]);
    vset(st.head, s[S.hea], s[S.hea + 1], s[S.hea + 2]);
    qx(Rq, -phi * DEG);
    for (let i = 0; i < 2; i++) {
      const o = S.foot + i * FOOT_N, f = st.foot[i], sg = i ? -1 : 1;
      // The ankle's world point back into the upright puppet (hips at (0, Y0, 0)).
      vset(vC, s[o] - hx, s[o + 1] - hy, s[o + 2] - hz);
      qrot(vC, Rq, vC);
      const pitch = s[o + 3] - phi, yaw = s[o + 4], curl = s[o + 5];
      ankleOff(pitch, curl, vB);
      const yr = sg * yaw * DEG;
      f.x = vC[0] - Math.sin(yr) * vB[0];
      f.z = vC[2] - Math.cos(yr) * vB[0];
      f.lift = Y0 + vC[1] - vB[1];
      f.pitch = pitch; f.yaw = yaw; f.curl = curl; f.plant = 0;
      st.kneeOut[i] = s[S.ko];
      const oa = S.arm + i * ARM_N, a = st.arm[i];
      a.out = s[oa]; a.fwd = s[oa + 1]; a.elbow = s[oa + 2]; a.in = s[oa + 3]; a.hang = s[oa + 4];
      a.hand[2] = s[oa + 5]; a.hand[0] = s[oa + 6];
      const oh = S.hand + i * HAND_N;
      if (s[oh] > 0) handAt(i, s[oh], s[oh + 1], s[oh + 2], s[oh + 3], 1, phi, hx, hy, hz);
    }
    st.jaw = s[S.jaw];
    return st;
  }
  /** Turn the solved pose about the hips by the state's tilt, move the hips to its point, and set it on the floor. */
  function place(pose, s) {
    qx(Rq, s[S.phi] * DEG);
    qmul(pose.q[B.Hips], Rq, pose.q[B.Hips]);
    vset(pose.hips, s[S.hx], s[S.hy], s[S.hz]);
    settle(pose, s[S.down]);
    return pose;
  }

  // ---- marks ----
  /** An attack's marks (seconds): telegraph, armour, active, second, recovery, end. */
  function attackMarks(a, extra = {}) {
    const len = a.second ? a.second + a.active : a.active;
    const m = { telegraph: 0, armour: sec(a.armour), active: sec(a.telegraph), recovery: sec(a.telegraph + len), end: sec(a.telegraph + len + a.recovery), ...extra };
    if (a.second) m.second = sec(a.telegraph + a.second);
    return m;
  }
  const total = (a) => a.telegraph + (a.second ? a.second + a.active : a.active) + a.recovery;

  // ======================================================================================
  // Gaits
  // ======================================================================================
  const spec = GAITS[variant];
  const gaitFor = (s, speed) => kit.gait({ ...s, step: (speed * s.period) / (2 * L) });
  const gShamble = gaitFor(spec.shamble, foe.speed.patrol), gLurch = gaitFor(spec.lurch, foe.speed.chase);

  // The Gleaner's hands as forelegs: each planted spot slides back under it at the ground speed
  // like a foot's, then swings forward in an arc. Offsets: when each hand lands (gait phase).
  // A straight arm sweeps only about ±0.25 m round the spot under its shoulder (z ≈ 0.4), so the
  // stance is short (duty × stride ≈ 0.44 m) and centred there (cz); the hands step quickly.
  const PROWL_HANDS = { off: [0.25, 0.75], duty: 0.38, lift: 0.08, cz: 0.44 };
  const GALLOP_HANDS = { off: [0.56, 0.06], duty: 0.27, lift: 0.15, cz: 0.48 };
  function gaitHands(p, g, H) {
    for (let i = 0; i < 2; i++) {
      const ph = frac(p - H.off[i]), d = H.duty, sw = 1 - d, stride = g.stride;
      let z, lift, curl;
      if (ph < d) {
        z = stride * (d / 2 - ph);
        lift = 0;
        curl = -62;
      } else {
        const u = (ph - d) / sw;
        z = hermite(-stride * d * 0.5, stride * d * 0.5, -stride * sw, -stride * sw, u);
        lift = H.lift * Math.sin(Math.PI * u);
        curl = -62 + 50 * Math.sin(Math.PI * u);
      }
      handAt(i, 1, (i ? -1 : 1) * HX, HAND_H + lift, H.cz + z);
      st.arm[i].hand[2] = curl;
    }
  }

  function shambleFill(t) {
    const p = t / gShamble.period;
    gShamble.fill(p);
    if (quad) gaitHands(p, gShamble, PROWL_HANDS);
    else if (variant === "laidout") {
      // The palms stay turned back; a twitch of the fingers now and then.
      for (let i = 0; i < 2; i++) st.arm[i].hand[2] = pos.hand[2] - 6 * Math.max(0, Math.sin(TAU * p + i * 2.1));
    } else {
      // Mallet fists clenching with the stride.
      for (let i = 0; i < 2; i++) st.arm[i].hand[2] = pos.hand[2] - 8 * (0.5 + 0.5 * Math.sin(TAU * p + i * Math.PI));
    }
    // The jaw hangs a little open, slack.
    st.jaw = 0.04 + 0.03 * Math.sin(TAU * p);
  }
  function lurchFill(t) {
    const p = t / gLurch.period, th = TAU * p;
    gLurch.fill(p);
    if (quad) {
      // The back flexes and stretches with each bound (before the hands: they reach from the hips).
      st.spine[0] += 5 * Math.sin(2 * th + 0.6);
      st.pelvis[0] -= 3 * Math.sin(2 * th + 0.6);
      st.neck[0] -= 3 * Math.sin(2 * th + 1.4);
      gaitHands(p, gLurch, GALLOP_HANDS);
    } else if (variant === "laidout") {
      // Reaching: the right arm ahead and low, the left hanging back; clawed hands.
      const r = st.arm[1], l = st.arm[0];
      r.fwd += 16; r.out += 2; r.elbow += 4; r.hand[2] = 18;
      l.fwd -= 10; l.elbow += 6; l.hand[2] = 8;
      st.jaw = 0.12 + 0.08 * Math.sin(2 * th);
    } else {
      st.jaw = 0.1;
      for (let i = 0; i < 2; i++) st.arm[i].hand[2] = -38;
    }
  }
  const shamble = { name: "shamble", loop: true, duration: gShamble.period, speed: gShamble.speed, gait: true, stride: gShamble.stride, start: gShamble.start, marks: gShamble.marks, fill: shambleFill };
  const lurch = { name: "lurch", loop: true, duration: gLurch.period, speed: gLurch.speed, gait: true, stride: gLurch.stride, start: gLurch.start, marks: gLurch.marks, fill: lurchFill };
  add(shamble);
  add(lurch);
  // The built-in gaits' names play the same (anything that asks for a walk or a run).
  add({ ...shamble, name: "walk" });
  add({ ...lurch, name: "run" });

  // ======================================================================================
  // Standing about
  // ======================================================================================
  /** Stand, with the Gleaner's hands planted. */
  function base() {
    stand(st);
    if (quad) plantHands(1);
    return st;
  }

  // idle: 6 s, swaying, the head lolling, the jaw twitching; never quite still.
  const IDLE = 6;
  add({
    name: "idle", loop: true, duration: IDLE, marks: {},
    fill(t) {
      const u = t / IDLE, th = TAU * u;
      stand(st);
      const twitch = pulse(u, 0.33, 0.35, 0.37, 0.41) + 0.6 * pulse(u, 0.77, 0.785, 0.8, 0.83);
      if (variant === "laidout") {
        // A stood-up board: it tips fore and aft and side to side over its ankles.
        st.px += 0.012 * L * Math.sin(th);
        st.pelvis[2] += 1.4 * Math.sin(th);
        st.pelvis[0] += 1.2 * Math.sin(2 * th);
        st.spine[2] -= 1.6 * Math.sin(th - 0.4);
        st.head[2] += 7 * Math.sin(th - 0.9) + 3 * Math.sin(3 * th);
        st.neck[2] += 3 * Math.sin(th - 0.6);
        st.head[0] += 4 * Math.sin(2 * th - 0.5);
        st.head[1] += 6 * Math.sin(th + 0.3);
        const tw = pulse(u, 0.52, 0.535, 0.55, 0.6);
        st.arm[1].shrug += 9 * tw;
        st.head[2] -= 6 * tw;
        for (let i = 0; i < 2; i++) st.arm[i].hand[2] = pos.hand[2] - 14 * pulse(u, 0.15 + 0.4 * i, 0.17 + 0.4 * i, 0.2 + 0.4 * i, 0.26 + 0.4 * i);
      } else if (heavy) {
        // Heavy: the weight rolls from one bowed leg to the other, the fists clench.
        const rock = Math.sin(th);
        st.px += 0.035 * L * rock;
        st.pelvis[2] -= 3 * rock;
        st.spine[2] += 2.5 * Math.sin(th - 0.5);
        st.spine[0] += 2 * Math.sin(2 * th);
        st.head[1] += 12 * Math.sin(th + 0.4);
        st.head[2] += 4 * Math.sin(th - 1);
        for (let i = 0; i < 2; i++) {
          st.arm[i].shrug += 4 * Math.max(0, Math.sin(2 * th + i));
          st.arm[i].hand[2] = pos.hand[2] - 16 * (0.5 + 0.5 * Math.sin(2 * th + i * 2));
          st.arm[i].fwd += 3 * Math.sin(th + i * Math.PI);
        }
      } else {
        // On all fours: the head weaving low, the back arching, a hand lifted and set down.
        st.head[1] += 14 * Math.sin(th);
        st.neck[1] += 6 * Math.sin(th);
        st.head[0] += 5 * Math.sin(2 * th + 0.7);
        st.spine[0] += 3 * Math.sin(2 * th);
        st.pelvis[2] += 2 * Math.sin(th - 0.4);
        st.px += 0.01 * L * Math.sin(th - 0.4);
      }
      if (quad) {
        plantHands(1);
        // The right hand lifts, scrapes and is set down again.
        const lift = pulse(u, 0.45, 0.5, 0.6, 0.66), scrape = Math.sin(TAU * 4 * u);
        if (lift > 0) {
          handAt(1, 1, -HX - 0.03 * lift, HAND_H + 0.1 * lift + 0.02 * lift * scrape, HZ + 0.05 * lift);
          st.arm[1].hand[2] = lerp(-62, -10, lift);
        }
      }
      st.jaw = 0.05 * (1 + Math.sin(th + 1)) + 0.35 * twitch;
    },
  });

  // suspicious: 2 s loop: the head cocks, tips back, two sniffs, back down.
  const SUS = 2;
  add({
    name: "suspicious", loop: true, duration: SUS, marks: {},
    fill(t) {
      const u = t / SUS;
      base();
      const cock = pulse(u, 0.02, 0.2, 0.76, 0.97);
      const back = pulse(u, 0.18, 0.36, 0.68, 0.9);
      const sn = pulse(u, 0.4, 0.44, 0.46, 0.5) + pulse(u, 0.53, 0.57, 0.59, 0.63);
      const tw = pulse(u, 0.62, 0.66, 0.7, 0.82);
      // Hunched forward toward it, the head cocked, then tipped back to sniff.
      st.head[2] += 24 * cock; st.neck[2] += 8 * cock; st.head[1] += 8 * cock;
      st.spine[0] += 7 * cock; st.pelvis[0] += 2 * cock;
      st.head[0] -= 26 * back + 6 * sn; st.neck[0] -= 12 * back;
      st.spine[0] -= 3 * back + 2 * sn; st.chest[0] -= 3 * sn;
      st.jaw = 0.12 * back + 0.15 * sn;
      if (quad) {
        // The front rises off the hands a little, the hands stay down.
        st.pelvis[0] -= 10 * back; st.neck[0] += 5 * back;
        plantHands(1);
      } else {
        for (let i = 0; i < 2; i++) {
          st.arm[i].hand[2] += -14 * sn;
          st.arm[i].shrug += 7 * cock;
        }
        // The right hand twitches up, clawing.
        st.arm[1].fwd += 16 * tw; st.arm[1].elbow += 22 * tw; st.arm[1].hand[2] = lerp(st.arm[1].hand[2], 30, tw);
      }
    },
  });

  // search: 4 s loop: a long look one way, then the other, a shuffle round each time.
  const SEARCH = 4;
  const LOOK = K(0, 0, 18, 0, 66, 1, 102, 1, 150, -1, 186, -1, 228, 0, 240, 0);
  add({
    name: "search", loop: true, duration: SEARCH, marks: {},
    fill(t) {
      const u = t / SEARCH, look = keyed(LOOK, t);
      base();
      st.pelvis[1] += 12 * look; st.spine[1] += 16 * look; st.neck[1] += 12 * look; st.head[1] += 20 * look;
      st.head[2] -= 6 * look; st.head[0] -= 6 * Math.abs(look);
      // A shuffle with each turn: the foot on the turning side lifts and sets down turned.
      const stepL = pulse(u, 0.08, 0.14, 0.16, 0.24), stepR = pulse(u, 0.4, 0.46, 0.48, 0.56);
      st.foot[0].lift += 0.05 * L * stepL; st.foot[0].z += 0.03 * L * stepL;
      st.foot[1].lift += 0.05 * L * stepR; st.foot[1].z += 0.03 * L * stepR;
      st.foot[0].yaw += 10 * look; st.foot[1].yaw -= 10 * look;
      st.jaw = 0.06 + 0.1 * pulse(u, 0.27, 0.3, 0.33, 0.37);
      if (quad) {
        plantHands(1);
        // The front swings round: each hand is lifted and set down toward the look.
        const hl = pulse(u, 0.12, 0.17, 0.2, 0.26), hr = pulse(u, 0.44, 0.49, 0.52, 0.58);
        handAt(0, 1, HX + 0.06 * look * hl, HAND_H + 0.08 * hl, HZ);
        handAt(1, 1, -HX + 0.06 * look * hr, HAND_H + 0.08 * hr, HZ);
      }
    },
  });

  // The Gleaner's forepaws held up off the floor (as angles, and as where the hands go when it
  // rears up: root space, from their planted spots along one point so the arm never flips over);
  // a foot set forward for a lean.
  const PAWS = { out: 16, fwd: 60, elbow: 80, in: 20, hang: 0.6, hand: [0, 0, -50] };
  /** Both hands from their planted spots toward paws held up at (±x, y, z) by w (Gleaner). */
  function pawsUp(w, x, y, z, swing = 0) {
    for (let i = 0; i < 2; i++) {
      const s = i ? -1 : 1;
      handAt(i, 1, lerp(s * HX, s * x, w), lerp(HAND_H, y, w), lerp(HZ, z + s * swing, w), 1 - 0.6 * w);
      st.arm[i].hand[2] = lerp(-62, -50, w);
    }
  }
  const LEAN_IN = [{ z: 0.12 * L, pitch: 0 }, null];

  // sniff: 1.5 s at a post: leans in, the head tipped up, three sniffs, draws back.
  const SNIFF = sec(F.sniff);
  add({
    name: "sniff", loop: false, duration: SNIFF, marks: { end: SNIFF },
    fill(t) {
      const u = t / SNIFF;
      base();
      const lean = pulse(u, 0.04, 0.28, 0.74, 0.96), up = pulse(u, 0.16, 0.34, 0.7, 0.9);
      const sn = pulse(u, 0.36, 0.4, 0.42, 0.46) + pulse(u, 0.48, 0.52, 0.54, 0.58) + pulse(u, 0.6, 0.64, 0.66, 0.7);
      st.pz += 0.12 * L * lean; st.spine[0] += 14 * lean;
      st.neck[0] -= 14 * up; st.head[0] -= 30 * up + 6 * sn; st.chest[0] -= 3 * sn;
      st.head[2] += 8 * lean;
      st.jaw = 0.1 * up + 0.15 * sn;
      if (quad) {
        // Rears up on its legs a little toward him.
        st.pelvis[0] -= 22 * up; st.neck[0] += 6 * up; st.drop -= 0.06 * L * up;
        pawsUp(up, 0.15, 0.62, 0.5);
      } else {
        feet(st, LEAN_IN, lean);
        for (let i = 0; i < 2; i++) st.arm[i].hand[2] -= 10 * sn;
      }
    },
  });

  // groan: 0.8 s: the head goes back, then the jaw drops to the full.
  const GROAN = sec(48);
  add({
    name: "groan", loop: false, duration: GROAN, marks: { gape: GROAN * 0.3, end: GROAN },
    fill(t) {
      const u = t / GROAN;
      base();
      const back = pulse(u, 0, 0.24, 0.72, 1), gape = pulse(u, 0.2, 0.34, 0.66, 0.88), heave = pulse(u, 0.1, 0.3, 0.6, 0.95);
      st.neck[0] -= 14 * back; st.head[0] -= 34 * back; st.spine[0] -= 8 * heave; st.chest[0] -= 8 * heave;
      for (let i = 0; i < 2; i++) st.arm[i].shrug += 8 * heave;
      st.act[A.gape] = gape;
      st.jaw = gape;
      if (quad) {
        st.pelvis[0] -= 16 * back;
        plantHands(1);
      } else for (let i = 0; i < 2; i++) {
        // The arms come up and out from the sides.
        st.arm[i].out += 18 * heave; st.arm[i].fwd += 12 * heave; st.arm[i].elbow += 14 * heave;
      }
    },
  });

  // ======================================================================================
  // Attacks: each as long as FOE_FRAMES says (telegraph + active (+ second) + recovery). The
  // telegraph reads at 64 px/m: an arm up (or both arms out), the head back, then the jaw drops.
  // ======================================================================================
  /** Head back by w (neck and head pitched up), the jaw allowed open once it is. */
  function headBack(w, deg = 24) {
    st.neck[0] -= deg * 0.4 * w;
    st.head[0] -= deg * w;
  }
  /** The jaw: `g` 0..1 asks for the full gape (act gape and the jaw channel). */
  function gape(g) {
    st.act[A.gape] = Math.max(st.act[A.gape], g);
    st.jaw = Math.max(st.jaw, g);
  }
  const clawHand = (a, c) => (a.hand[2] = lerp(a.hand[2], 32, c));

  if (variant === "laidout") {
    // ---- Swipe: the right arm rises up and back, the head goes back, the jaw drops; it chops
    // down and across, overbalances onto the right foot and comes back up.
    const a = F.swipe, T = sec(total(a)), f0 = a.telegraph, f1 = a.telegraph + a.active;
    const UP = { out: 30, fwd: 152, elbow: 42, in: 50, hang: 1, hand: [0, 0, 34] };
    const CHOP = { out: 10, fwd: 72, elbow: 12, in: 40, hang: 1, hand: [0, 0, 14] };
    const THRU = { out: -4, fwd: 26, elbow: 26, in: 80, hang: 1, hand: [0, 0, -8] };
    const wUp = K(0, 0, 22, 1, f0 + 4, 1, f1 + 8, 0);
    const wChop = K(f0, 0, f0 + 4, 1, f1 + 2, 1, f1 + 14, 0);
    const wThru = K(f0 + 3, 0, f1 + 4, 1, f1 + 26, 1, a.telegraph + a.active + a.recovery - 2, 0);
    const turn = K(0, 0, 24, -14, f0, -16, f1, 18, f1 + 26, 12, total(a), 0);
    const lean = K(0, 0, 24, -5, f0, -6, f1 + 2, 16, f1 + 26, 12, total(a), 0);
    const back = K(0, 0, 14, 1, f0, 1, f1 + 4, 0.2, f1 + 30, 0);
    // The jaw wide while the head is back; it snaps shut on the chop.
    const jaw = K(0, 0, 12, 0, 22, 1, f0 + 1, 1, f0 + 5, 0.25, f1 + 34, 0);
    const step = K(0, 0, f0, 0, f1 + 2, 1, f1 + 30, 1, total(a) - 4, 0);
    add({
      name: "swipe", loop: false, duration: T, marks: attackMarks(a), snaps: [[sec(f0 - 1), sec(f1 + 3)]],
      fill(t) {
        stand(st);
        arm(st, 1, UP, keyed(wUp, t));
        arm(st, 1, CHOP, keyed(wChop, t));
        arm(st, 1, THRU, keyed(wThru, t));
        const tr = keyed(turn, t), ln = keyed(lean, t), sp = keyed(step, t);
        st.spine[1] += tr; st.pelvis[1] += tr * 0.4; st.spine[0] += ln; st.pelvis[0] += ln * 0.3;
        headBack(keyed(back, t), 26);
        gape(keyed(jaw, t));
        // The left arm swings back for balance as the right one chops.
        st.arm[0].fwd -= 18 * sp; st.arm[0].out += 6 * sp;
        // Overbalanced: the right foot steps forward under the chop and back again.
        st.foot[1].z += 0.24 * L * sp; st.pz += 0.08 * L * sp; st.drop += 0.03 * L * sp;
        st.foot[1].lift += 0.06 * L * (pulse(t, sec(f0 - 2), sec(f0 + 3), sec(f0 + 3), sec(f1 + 2)) + pulse(t, T - sec(26), T - sec(16), T - sec(16), T - sec(4)));
      },
    });

    // ---- Grab: both arms open wide (claws up), it leans and lunges 0.5 m, the arms close round
    // where he was; it hangs on the reach, then steps the rear foot up and straightens.
    const g = F.grab, TG = sec(total(g)), g0 = g.telegraph, g1 = g.telegraph + g.active, lunge = FOE_TIMERS.lunge;
    const OPEN = { out: 58, fwd: 104, elbow: 56, in: 70, hang: 1, hand: [0, 0, 30] };
    // Closing round him: the elbows bent, the claws meeting in front of the chest (a clutch).
    const CLOSE = { out: 22, fwd: 64, elbow: 78, in: 86, hang: 1, hand: [0, 0, 20] };
    const wOpen = K(0, 0, 26, 1, g0 + 2, 1, g0 + 8, 0);
    const wClose = K(g0 + 2, 0, g0 + 8, 1, g1 + 14, 1, total(g) - 6, 0);
    const lean2 = K(0, 0, 30, 10, g0, 13, g0 + lunge, 18, g1 + 14, 16, total(g), 0);
    const back2 = K(0, 0, 16, 1, g0 + lunge, 1, g1 + 10, 0.3, total(g) - 10, 0);
    // The jaw wide while the head is back; it bites shut as the arms close.
    const jaw2 = K(0, 0, 16, 0, 26, 1, g0 + 2, 1, g0 + 8, 0.25, g1 + 30, 0);
    // The lunge (the root runs 0.5 m): the front foot steps out and the rear (left) one drags
    // after it on its toes, so it ends a short split, not a stretched one.
    const rear = K(0, 0, g0, 0, g0 + lunge, -0.24, g1 + 20, -0.22, g1 + 40, 0);
    const front = K(0, 0, g0 - 2, 0, g0 + lunge, 0.15, g1 + 30, 0.15, g1 + 44, 0);
    add({
      name: "grab", loop: false, duration: TG, marks: attackMarks(g, { lunge: sec(g0) }), snaps: [[sec(g0), sec(g0 + 9)]],
      fill(t) {
        stand(st);
        for (let i = 0; i < 2; i++) {
          arm(st, i, OPEN, keyed(wOpen, t));
          arm(st, i, CLOSE, keyed(wClose, t));
        }
        const ln = keyed(lean2, t);
        st.spine[0] += ln; st.pelvis[0] += ln * 0.35; st.pz += 0.004 * L * ln;
        headBack(keyed(back2, t), 34);
        gape(keyed(jaw2, t));
        st.foot[0].z += keyed(rear, t);
        st.foot[1].z += keyed(front, t);
        st.foot[1].lift += 0.08 * L * pulse(t, sec(g0 - 2), sec(g0 + 2), sec(g0 + 3), sec(g0 + lunge + 1));
        st.foot[0].lift += 0.07 * L * pulse(t, sec(g1 + 20), sec(g1 + 30), sec(g1 + 30), sec(g1 + 40));
        st.foot[1].lift += 0.04 * L * pulse(t, sec(g1 + 32), sec(g1 + 37), sec(g1 + 38), sec(g1 + 44));
        st.foot[0].pitch += 30 * smooth((t - sec(g0)) / sec(lunge)) * (1 - smooth((t - sec(g1 + 20)) / sec(8)));
      },
    });
  }

  if (heavy) {
    // ---- Overhead: both fists up behind the head, the body arched back, the jaw wide; it slams
    // them down onto the ground in front and stays folded over (the opening), then heaves up.
    const a = F.overhead, T = sec(total(a)), f0 = a.telegraph, f1 = a.telegraph + a.active;
    const UP = { out: 22, fwd: 166, elbow: 86, in: 90, hang: 1, hand: [0, 0, -24] };
    const SLAM = { out: 6, fwd: 58, elbow: 14, in: 84, hang: 1, hand: [0, 0, -30] };
    const LOW = { out: 10, fwd: 30, elbow: 22, in: 60, hang: 1, hand: [0, 0, -34] };
    const wUp = K(0, 0, 30, 1, f0, 1, f0 + 6, 0);
    const wSlam = K(f0, 0, f0 + 5, 1, f1 + 6, 1, f1 + 22, 0);
    const wLow = K(f1 + 4, 0, f1 + 20, 1, total(a) - 30, 1, total(a), 0);
    const arch = K(0, 0, 30, -10, f0, -12, f0 + 5, 26, f1, 40, total(a) - 34, 36, total(a), 0);
    const knees = K(0, 0, 20, -0.02, f0, -0.02, f1, 0.14, total(a) - 30, 0.12, total(a), 0);
    const back = K(0, 0, 16, 1, f0, 1, f0 + 6, 0, total(a), 0);
    const jaw = K(0, 0, 16, 0, 28, 1, f0, 1, f0 + 5, 0.3, f1 + 40, 0);
    const stomp = K(0, 0, f0 - 6, 0, f0 + 2, 1, total(a) - 26, 1, total(a) - 4, 0);
    add({
      name: "overhead", loop: false, duration: T, marks: attackMarks(a), snaps: [[sec(f0), sec(f1 + 2)]],
      fill(t) {
        stand(st);
        for (let i = 0; i < 2; i++) {
          arm(st, i, UP, keyed(wUp, t));
          arm(st, i, SLAM, keyed(wSlam, t));
          arm(st, i, LOW, keyed(wLow, t));
        }
        const ar = keyed(arch, t), sp = keyed(stomp, t);
        st.spine[0] += ar * 0.7; st.chest[0] += ar * 0.15; st.pelvis[0] += ar * 0.25;
        st.drop += keyed(knees, t) * L;
        headBack(keyed(back, t), 24);
        gape(keyed(jaw, t));
        // The right foot stamps forward with the slam.
        st.foot[1].z += 0.2 * L * sp;
        st.foot[1].lift += 0.1 * L * pulse(t, sec(f0 - 8), sec(f0 - 2), sec(f0 - 2), sec(f0 + 2)) + 0.06 * L * pulse(t, T - sec(26), T - sec(16), T - sec(16), T - sec(4));
        st.pz += 0.06 * L * sp;
      },
    });

    // ---- Shove: the elbows drawn back, fists at the chest, the head back; both arms thrust
    // out with a step, then it settles back.
    const b = F.shove, TB = sec(total(b)), b0 = b.telegraph, b1 = b.telegraph + b.active;
    const COCK = { out: 36, fwd: -52, elbow: 112, in: 20, hang: 1, hand: [0, 0, -30] };
    const PUSH = { out: 14, fwd: 86, elbow: 10, in: 20, hang: 1, hand: [0, 0, 26] };
    const wCock = K(0, 0, 12, 1, b0, 1, b0 + 4, 0);
    const wPush = K(b0, 0, b0 + 4, 1, b1 + 8, 1, total(b), 0);
    const sit = K(0, 0, 12, -6, b0, -7, b0 + 4, 14, b1 + 8, 12, total(b), 0);
    const backB = K(0, 0, 10, 1, b0, 1, b1, 0.3, total(b), 0);
    const jawB = K(0, 0, 8, 0, 18, 1, b0 + 1, 1, b0 + 6, 0.25, b1 + 24, 0);
    const step = K(0, 0, b0 - 2, 0, b0 + 4, 1, b1 + 14, 1, total(b) - 2, 0);
    add({
      name: "shove", loop: false, duration: TB, marks: attackMarks(b), snaps: [[sec(b0 - 1), sec(b1 + 2)]],
      fill(t) {
        stand(st);
        for (let i = 0; i < 2; i++) {
          arm(st, i, COCK, keyed(wCock, t));
          arm(st, i, PUSH, keyed(wPush, t));
        }
        const s = keyed(sit, t), sp = keyed(step, t);
        st.spine[0] += s; st.pelvis[0] += s * 0.3;
        headBack(keyed(backB, t), 22);
        gape(keyed(jawB, t));
        st.foot[0].z += 0.22 * L * sp;
        st.foot[0].lift += 0.08 * L * pulse(t, sec(b0 - 3), sec(b0 + 1), sec(b0 + 1), sec(b0 + 5)) + 0.05 * L * pulse(t, TB - sec(16), TB - sec(10), TB - sec(10), TB - sec(3));
        st.pz += 0.1 * L * sp;
      },
    });
  }

  if (quad) {
    // ---- Rake: it crouches and rears a little, the right claw goes up; it rakes down, the left
    // claw goes up and rakes (the second hit), and it drops back onto its hands.
    const a = F.rake, T = sec(total(a)), f0 = a.telegraph, s0 = a.telegraph + a.second, f1 = s0 + a.active;
    const UP = { out: 30, fwd: 138, elbow: 52, in: 40, hang: 1, hand: [0, 0, 36] };
    const RAKE = { out: 16, fwd: 40, elbow: 26, in: 50, hang: 1, hand: [0, 0, 10] };
    const rUp = K(0, 0, 11, 1, f0, 1, f0 + 4, 0);
    const rRake = K(f0, 0, f0 + 5, 1, f0 + 12, 1, f0 + 20, 0);
    const rOff = K(0, 0, 10, 1, f0 + 12, 1, f0 + 20, 0);
    const lUp = K(f0 + 4, 0, s0 - 2, 1, s0, 1, s0 + 4, 0);
    const lRake = K(s0, 0, s0 + 5, 1, f1 + 6, 1, f1 + 18, 0);
    const lOff = K(f0 + 1, 0, f0 + 10, 1, f1 + 6, 1, f1 + 18, 0);
    const rear = K(0, 0, 10, 1, f1 + 8, 1, total(a) - 8, 0);
    const crouch = K(0, 0, 10, 1, f0, 1, f0 + 6, 0.4, f1, 0.4, total(a), 0);
    const twist = K(0, 0, 10, -14, f0, -16, f0 + 6, 14, s0, 18, s0 + 6, -16, f1 + 8, -10, total(a), 0);
    const back = K(0, 0, 9, 1, f1, 1, total(a) - 10, 0);
    const jaw = K(0, 0, 8, 0, 18, 1, f1 + 2, 1, f1 + 26, 0);
    const lunge = K(0, 0, f0, 0, f0 + 5, 1, s0, 0.5, s0 + 5, 1, f1 + 10, 0.6, total(a), 0);
    add({
      name: "rake", loop: false, duration: T, marks: attackMarks(a), snaps: [[sec(f0 - 1), sec(f0 + 6)], [sec(s0 - 1), sec(s0 + 6)]],
      fill(t) {
        stand(st);
        const r = keyed(rear, t), c = keyed(crouch, t), ln = keyed(lunge, t);
        st.pelvis[0] -= 20 * r; st.neck[0] += 10 * r; st.drop += 0.06 * L * c; st.pz += 0.08 * L * ln;
        const tw = keyed(twist, t);
        st.spine[1] += tw; st.neck[1] -= tw * 0.5;
        headBack(keyed(back, t), 16);
        gape(keyed(jaw, t));
        plantHands(1);
        // Each claw comes off the floor, up, and rakes; the planted reach fades out as it lifts.
        const ro = keyed(rOff, t), lo = keyed(lOff, t);
        st.arm[1].atW *= 1 - ro; st.arm[0].atW *= 1 - lo;
        arm(st, 1, UP, keyed(rUp, t) * ro);
        arm(st, 1, RAKE, keyed(rRake, t) * ro);
        arm(st, 0, UP, keyed(lUp, t) * lo);
        arm(st, 0, RAKE, keyed(lRake, t) * lo);
        clawHand(st.arm[1], ro);
        clawHand(st.arm[0], lo);
      },
    });

    {
    // ---- Glean: from 1.8–2.6 m it drops low, draws the right arm back and scuttles 1.0 m in
    // (the sim moves the root over telegraph frames 6–30), snatches up at the flame, then hops
    // back (if it got the ember, the sim moves it 1.2 m) with the fist pulled in to the chest.
    const g = F.glean, TG = sec(total(g)), g0 = g.telegraph, g1 = g.telegraph + g.active, sc = FOE_TIMERS.scuttleFrom, hop = FOE_TIMERS.hop;
    // Drawn back: the right hand up beside the hip (root space), the elbow cocked out and back.
    const DRAWN = [-0.3, 0.6, -0.1];
    const SNATCH = { out: 8, fwd: 100, elbow: 6, in: 10, hang: 1, hand: [0, 0, 24] };
    const CLUTCH = { out: 10, fwd: 48, elbow: 124, in: 70, hang: 1, hand: [0, 0, -80] };
    const wOff = K(0, 0, 8, 1, g1 + hop + 12, 1, total(g) - 4, 0);
    const wDrawn = K(0, 0, 14, 1, g0, 1, g0 + 3, 0);
    const wSnatch = K(g0, 0, g0 + 3, 1, g1, 1, g1 + 10, 0);
    const wClutch = K(g1, 0, g1 + 10, 1, g1 + hop + 10, 1, total(g) - 8, 0);
    const low = K(0, 0, 12, 1, g0, 1, g0 + 3, 0, g1 + hop, 0.6, total(g), 0);
    const rear = K(0, 0, g0 - 2, 0, g0 + 3, 1, g1 + 2, 0.6, g1 + hop, 0, total(g), 0);
    const back = K(0, 0, 4, 0, 14, 1, g1, 1, g1 + 16, 0);
    const jaw = K(0, 0, 12, 0, 22, 1, g0 + 3, 1, g1 + 2, 0.1, g1 + 12, 0);
    const air = K(g1, 0, g1 + 3, 1, g1 + hop - 2, 1, g1 + hop + 2, 0);
    const pat = K(0, 0, sc, 0, sc + 3, 1, g0 - 2, 1, g0, 0);
    const sv = (foe.attacks[1].scuttle || 1) / sec(g0 - sc), per = 0.2;
    add({
      name: "glean", loop: false, duration: TG, marks: attackMarks(g, { scuttle: sec(sc), hop: sec(g1) }), snaps: [[sec(g0 - 1), sec(g1 + 2)]],
      fill(t) {
        stand(st);
        const lo = keyed(low, t), r = keyed(rear, t), ar = keyed(air, t), pt = keyed(pat, t);
        // Low: the hips sink, the trunk keeps its pitch (past 90° the arms' level frame turns over).
        st.drop += 0.1 * L * lo; st.pelvis[0] -= 18 * r; st.neck[0] += 8 * r - 6 * lo;
        st.pz += 0.14 * L * r;
        headBack(keyed(back, t), 18);
        gape(keyed(jaw, t));
        // The scuttle: quick short steps of the feet and the left hand at the scuttle's speed.
        for (let i = 0; i < 2; i++) {
          const ph = frac(t / per + i * 0.5), f = st.foot[i];
          const strideS = sv * per;
          if (ph < 0.5) f.z += pt * strideS * (0.25 - ph);
          else {
            const u = (ph - 0.5) / 0.5;
            f.z += pt * hermite(-strideS * 0.25, strideS * 0.25, -strideS * 0.5, -strideS * 0.5, u);
            f.lift += pt * 0.05 * L * Math.sin(Math.PI * u);
          }
        }
        // The hop: both feet off the floor.
        st.foot[0].lift += 0.07 * L * ar; st.foot[1].lift += 0.07 * L * ar; st.drop -= 0.05 * L * ar;
        for (let i = 0; i < 2; i++) st.foot[i].plant = 1 - ar;
        plantHands(1);
        const ph = frac(t / per + 0.25);
        if (pt > 0) handAt(0, 1, HX, HAND_H + pt * 0.05 * Math.max(0, Math.sin(TAU * ph)), HZ + pt * sv * per * 0.25 * Math.cos(TAU * ph));
        st.arm[0].atW *= 1 - ar;
        arm(st, 0, PAWS, ar);
        // The right hand: from its planted spot up and back beside the hip (one point, lifted on
        // the way so it clears the floor), then flung out at the flame and pulled in to the chest.
        const dr = keyed(wDrawn, t), sn = keyed(wSnatch, t), cl = keyed(wClutch, t), off = keyed(wOff, t);
        const by = 0.22 * Math.sin(Math.PI * dr);
        handAt(1, 1, lerp(-HX, DRAWN[0], dr), lerp(HAND_H, DRAWN[1], dr) + by, lerp(HZ, DRAWN[2], dr), 1);
        st.arm[1].hand[2] = lerp(-62, 30, Math.max(dr, off * 0.5));
        st.arm[1].atW *= 1 - Math.max(sn, cl);
        arm(st, 1, SNATCH, sn);
        arm(st, 1, CLUTCH, cl);
      },
    });

    // ---- Gnaw (after a landed Glean): it sits back on its haunches and gnaws at the closed fist
    // with the stolen ember in it; the ember goes out (no light), the fist opens and drops.
    const GN = sec(g.gnaw);
    const sitG = K(0, 0, 8, 1, g.gnaw - 8, 1, g.gnaw, 0);
    const fist = K(0, 0, 14, 1, g.gnaw - 14, 1, g.gnaw - 2, 0);
    const MOUTH = [0, 0, 0];
    add({
      name: "gnaw", loop: false, duration: GN, marks: { end: GN },
      sample(t, pose) {
        stand(st);
        const s = keyed(sitG, t), fw = keyed(fist, t), chew = Math.sin(TAU * 6 * t);
        st.pelvis[0] -= 30 * s; st.drop += 0.08 * L * s; st.neck[0] += 14 * s; st.head[0] += (12 + 6 * chew) * s;
        st.jaw = s * (0.2 + 0.18 * (0.5 + 0.5 * chew));
        plantHands(1, -0.14 * s);
        // Where the mouth is (solved once with both hands down), then the right fist goes from its
        // planted spot up to it along one point, so it never lets go of the floor in a jump.
        finish(st, pose);
        lowest(pose);
        qrot(MOUTH, fkR[B.Head], vset(vC, -0.02, -0.07 - 0.01 * chew, 0.1));
        const mx = fkP[B.Head][0] + MOUTH[0], my = fkP[B.Head][1] + MOUTH[1], mz = fkP[B.Head][2] + MOUTH[2];
        handAt(1, 1, lerp(-HX, mx, fw), lerp(HAND_H, my, fw), lerp(HZ - 0.14 * s, mz, fw), 1 - fw, 0, pose.hips[0], pose.hips[1], pose.hips[2]);
        st.arm[1].hand[2] = lerp(-62, -85, fw);
        return finish(st, pose);
      },
    });
      }
  }

  // ---- The drag off a post (every variant, 1.0 s): it reaches up for him on the hook (his
  // collar about 1.45 m up, 0.4 m ahead), takes hold, and pulls him down, stepping back.
  {
    const a = F.drag, T = sec(total(a)), f0 = a.telegraph, f1 = a.telegraph + a.active;
    const reach = K(0, 0, 16, 1, f1, 1, f1 + 8, 0.6, total(a) - 4, 0);
    const pull = K(f0, 0, f1 + 4, 1, f1 + 16, 1, total(a), 0);
    const back = K(0, 0, 10, 1, f1, 1, f1 + 14, 0, total(a), 0);
    const jaw = K(0, 0, 8, 0, 16, 1, f1, 0.6, f1 + 14, 0);
    const rise = K(0, 0, 14, 1, f1 + 10, 1, total(a) - 4, 0);
    const stepB = K(f1, 0, f1 + 10, 1, total(a) - 8, 1, total(a), 0);
    const H = quad ? 1.38 : heavy ? 1.4 : 1.46;
    // The arms raised with the reach, so the angles and the reach agree (no swing through the middle).
    const UP = { out: 18, fwd: 150, elbow: 36, in: 40, hang: 1 };
    const PULL = { out: 12, fwd: 34, elbow: 70, in: 60, hang: 1 };
    add({
      name: "drag", loop: false, duration: T, marks: attackMarks(a), snaps: [[sec(f0 - 1), sec(f1 + 4)]],
      fill(t) {
        stand(st);
        const r = keyed(reach, t), p = keyed(pull, t), up = quad ? keyed(rise, t) : 0, sb = keyed(stepB, t);
        if (quad) {
          // Up on its hind legs to reach him.
          st.pelvis[0] -= 54 * up; st.spine[0] -= 10 * up; st.neck[0] += 30 * up; st.head[0] += 22 * up;
          st.drop -= 0.26 * L * up;
        }
        headBack(keyed(back, t), 26);
        gape(keyed(jaw, t));
        // The hands go up to him, then come down to the waist, pulling.
        const y = lerp(H, 0.95, p), z = lerp(0.42, 0.22, p), w = Math.max(r, p * 0.9);
        for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1;
          // The Gleaner's hands leave their planted spots for him (one point, full weight).
          if (quad) handAt(i, 1, lerp(s * HX, s * 0.13, w), lerp(HAND_H, y, w), lerp(HZ, z, w), 1 - w);
          else {
            arm(st, i, UP, r);
            arm(st, i, PULL, p * (1 - r));
            handAt(i, w, s * 0.13, y, z, 0);
          }
          if (quad) st.arm[i].hand[2] = lerp(-62, st.arm[i].hand[2], w);
          clawHand(st.arm[i], r);
          st.arm[i].hand[2] = lerp(st.arm[i].hand[2], -50, p);
        }
        st.spine[0] -= 10 * p; st.pelvis[0] -= 4 * p; st.pz -= 0.06 * L * sb;
        st.foot[1].z -= 0.2 * L * sb;
        st.foot[1].lift += 0.06 * L * pulse(t, sec(f1), sec(f1 + 5), sec(f1 + 5), sec(f1 + 10)) + 0.05 * L * pulse(t, T - sec(10), T - sec(5), T - sec(5), T);
      },
    });
  }

  // ---- grabHold (loop): it has him by the shoulders (his root 0.55 m ahead), shaking him and
  // snapping its jaw at him with the head back.
  {
    const HOLD = 0.9;
    add({
      name: "grabHold", loop: true, duration: HOLD, marks: {},
      fill(t) {
        stand(st);
        const th = (TAU * t) / HOLD, shake = Math.sin(th), snap = 0.5 + 0.5 * Math.sin(2 * th);
        if (quad) {
          st.pelvis[0] -= 52; st.spine[0] -= 8; st.neck[0] += 30; st.head[0] += 22; st.drop -= 0.26 * L;
        }
        st.spine[0] += 8; st.pz += 0.06 * L;
        st.spine[2] += 4 * shake; st.pelvis[2] -= 2 * shake; st.px += 0.015 * L * shake;
        headBack(0.9 + 0.1 * snap, 24);
        gape(0.35 + 0.65 * snap);
        for (let i = 0; i < 2; i++) {
          handAt(i, 1, (i ? -1 : 1) * 0.17 + 0.02 * shake, 1.28 + 0.02 * Math.sin(2 * th + i), 0.5, 0);
          clawHand(st.arm[i], 1);
        }
      },
    });
  }

  // ======================================================================================
  // Reactions
  // ======================================================================================
  // flinch (F.flinch: 0.25–0.35 s; the Thresher never flinches (0) but has a 0.25 s clip): the
  // head snaps back, the chest jolts, the arms jerk out, and it comes back.
  {
    const n = F.flinch || 15, T = sec(n);
    const j = K(0, 0, 3, 1, 7, 0.75, n, 0);
    const amp = heavy ? 0.4 : 1;
    add({
      name: "flinch", loop: false, duration: T, marks: { end: T }, snaps: [[0, sec(4)]],
      fill(t) {
        base();
        const k = keyed(j, t) * amp;
        st.head[0] -= 16 * k; st.neck[0] -= 8 * k; st.spine[0] -= 7 * k; st.chest[0] -= 4 * k;
        st.head[2] += 8 * k; st.spine[1] += 6 * k; st.pz -= 0.03 * L * k;
        if (quad) {
          st.pelvis[0] -= 14 * k;
          st.arm[0].atW *= 1 - 0.6 * k; st.arm[1].atW *= 1 - 0.6 * k;
        } else for (let i = 0; i < 2; i++) {
          st.arm[i].out += 14 * k; st.arm[i].fwd += 10 * k; st.arm[i].elbow += 18 * k; st.arm[i].shrug += 8 * k;
        }
        st.jaw = 0.3 * k;
      },
    });
  }

  // stagger (1.2 s; cut at 0.8 s for a Crook or a shake-free): reels back two steps, arms
  // flung out, and catches itself; it is back on its feet by 0.8 s.
  {
    const T = sec(F.stagger);
    const reel = K(0, 0, 8, 1, 20, 0.9, 40, 0.35, 52, 0.1, F.stagger, 0);
    const stepR = K(0, 0, 4, 0, 14, 1, 40, 1, 52, 0);
    const stepL = K(10, 0, 22, 1, 44, 1, 58, 0);
    const flail = Math.PI * 2 * 2.2;
    add({
      name: "stagger", loop: false, duration: T, marks: { end: T, steady: sec(48) }, snaps: [[0, sec(6)]],
      fill(t) {
        base();
        const r = keyed(reel, t), sr = keyed(stepR, t), sl = keyed(stepL, t), fl = Math.sin(flail * t) * r;
        st.spine[0] -= 10 * r; st.chest[0] -= 4 * r; st.pelvis[0] -= 4 * r; st.head[0] -= 14 * r; st.neck[0] -= 4 * r;
        st.spine[2] += 8 * fl; st.head[2] -= 10 * fl; st.pz -= 0.1 * L * r; st.drop += 0.04 * L * r;
        if (quad) {
          // It rears back off its hands and paws at the air.
          st.pelvis[0] -= 30 * r; st.neck[0] += 18 * r;
          pawsUp(r, 0.18, 0.72, 0.4, 0.08 * fl);
        } else for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1;
          st.arm[i].out += 40 * r + 12 * s * fl; st.arm[i].fwd += 30 * r - 15 * s * fl; st.arm[i].elbow += 25 * r; st.arm[i].shrug += 6 * r;
        }
        // Two steps back to catch itself, then the feet come back under it.
        st.foot[1].z -= 0.26 * L * sr; st.foot[0].z -= 0.16 * L * sl;
        st.foot[1].lift += 0.07 * L * (pulse(t, sec(4), sec(9), sec(9), sec(14)) + pulse(t, sec(40), sec(46), sec(46), sec(52)));
        st.foot[0].lift += 0.06 * L * (pulse(t, sec(12), sec(17), sec(17), sec(22)) + pulse(t, sec(46), sec(52), sec(52), sec(58)));
        st.jaw = 0.25 * r;
      },
    });
  }

  // blind (loop): both hands clamped over the eyes, the head shaking, staggering in place.
  {
    const BL = 1.6;
    add({
      name: "blind", loop: true, duration: BL, marks: {},
      fill(t) {
        stand(st);
        const th = (TAU * t) / BL, shake = Math.sin(2 * th), sway = Math.sin(th);
        if (quad) {
          // Sits back on its haunches to claw at its eyes.
          st.pelvis[0] -= 40; st.drop += 0.06 * L; st.neck[0] += 24; st.head[0] += 18;
        }
        st.head[1] += 16 * shake; st.neck[1] += 6 * shake; st.head[0] += 10; st.spine[0] += 6;
        st.spine[2] += 5 * sway; st.pelvis[2] -= 3 * sway; st.px += 0.03 * L * sway;
        for (let i = 0; i < 2; i++) {
          const s = i ? -1 : 1;
          kit.reachTo(st, i, 1, s * 0.035, 0.0, 0.11, "head");
          st.arm[i].elbow = 120; st.arm[i].in = 70; st.arm[i].out = 30; st.arm[i].fwd = 40; st.arm[i].hand[2] = -30;
          // Staggering: each foot lifts in turn as the weight rolls off it.
          if (!quad) {
            st.foot[i].lift += 0.05 * L * Math.max(0, -s * Math.sin(th + 0.4));
            st.foot[i].z += 0.04 * L * Math.max(0, -s * Math.sin(th + 0.4));
          }
        }
        st.jaw = 0.2 + 0.1 * shake;
      },
    });
  }

  // ======================================================================================
  // On the floor and over fences (floor states; see the top of the file)
  // ======================================================================================
  const hipX = rig.hipX, ank = rig.ankleH;
  /** Where the hips lie (z) on the back, and where they sit (the tucked feet end up under the root). */
  const hzLie = -0.5 * L, hzSit = -0.47 * L;
  const STAND = quad
    ? state({ hands: [[1, HX, HAND_H, HZ], [1, HX, HAND_H, HZ]], arms: [{ curl: -62 }, { curl: -62 }] })
    : state();
  const LIMP = { out: 18, fwd: 4, elbow: 14, in: 20, hang: 0, curl: -20, twist: 0 };
  /** On the back: legs out, toes up and falling outward, the head rolled to one side. */
  const LIE = quad
    ? state({
      // The Gleaner on its back: knees up, the long arms curled over it (a dead spider).
      phi: -90, hips: [0, trunkR, -0.35 * L], pelvis: [0, 0, 0], spine: [10, 0, 0], chest: 4, neck: [-6, 18, 0], head: [-10, 24, 10],
      feet: [[hipX * 1.6, ank, -0.35 * L + 0.5 * L, 0, 16, 1], [hipX * 1.6, ank, -0.35 * L + 0.46 * L, 0, 22, 1]],
      arms: [{ out: 30, fwd: 70, elbow: 100, in: 30, hang: 0, curl: 40 }, { out: 24, fwd: 82, elbow: 112, in: 40, hang: 0, curl: 30 }],
      kneeOut: 14, jaw: 0.3, down: 1,
    })
    : state({
      phi: -90, hips: [0, trunkR, hzLie], pelvis: [0, 0, 0], spine: [-2, 0, 0], chest: 0, neck: [-4, 14, 0], head: [-6, 22, 10],
      feet: [[hipX * 1.3, ank, hzLie + 0.97 * L, -60, 30, 0], [hipX * 1.3, ank, hzLie + 0.97 * L, -66, 24, 0]],
      arms: [LIMP, { ...LIMP, out: 24, elbow: 22 }],
      kneeOut: 0, jaw: 0.25, down: 1,
    });
  /** Asleep: the Laid-Out laid out straight (palms down, feet together), the others sprawled. */
  const SLEEP = variant === "laidout"
    ? state({
      phi: -90, hips: [0, trunkR, hzLie], pelvis: [0, 0, 0], spine: [0, 0, 0], chest: 0, neck: [0, 0, 0], head: [-4, 0, 0],
      feet: [[hipX * 0.9, ank, hzLie + 0.99 * L, -82, 8, 0], [hipX * 0.9, ank, hzLie + 0.99 * L, -82, 8, 0]],
      arms: [{ out: 6, fwd: 0, elbow: 2, in: 0, hang: 0, curl: -4, twist: 80 }, { out: 6, fwd: 0, elbow: 2, in: 0, hang: 0, curl: -4, twist: 80 }],
      jaw: 0.18, down: 1,
    })
    : LIE;
  /** Sitting up on the floor, legs out in front, propped on the hands behind. */
  const SIT = state({
    phi: quad ? -24 : -20, hips: [0, trunkR + 0.02, hzSit], pelvis: [0, 0, 0], spine: [10, 0, 0], chest: 2, neck: [6, 0, 0], head: [8, 0, 0],
    feet: [[hipX * 1.3, ank, hzSit + 0.95 * L, -76, 18, 0], [hipX * 1.3, ank, hzSit + 0.93 * L, -72, 22, 0]],
    arms: [{ out: 24, fwd: -36, elbow: 12, in: 0, hang: 0, curl: -70 }, { out: 24, fwd: -36, elbow: 12, in: 0, hang: 0, curl: -70 }],
    hands: [[1, 0.2, HAND_H, hzSit - 0.16], [1, 0.2, HAND_H, hzSit - 0.16]],
    jaw: 0.15, down: 0.6,
  });
  /** The feet drawn in under the knees, still sitting. */
  const TUCK = state({
    phi: -4, hips: [0, trunkR + 0.03, hzSit], pelvis: [0, 0, 0], spine: [16, 0, 0], chest: 2, neck: [10, 0, 0], head: [2, 0, 0],
    feet: [[hipX * 1.5, ank, hzSit + 0.5 * L, 0, 12, 1], [hipX * 1.5, ank, hzSit + 0.48 * L, 0, 14, 1]],
    arms: [{ out: 26, fwd: -10, elbow: 16, in: 0, hang: 0, curl: -70 }, { out: 26, fwd: -10, elbow: 16, in: 0, hang: 0, curl: -70 }],
    hands: [[1, 0.22, HAND_H, hzSit - 0.02], [1, 0.22, HAND_H, hzSit - 0.02]],
    kneeOut: 10, jaw: 0.1, down: 0.3,
  });
  /** Up over the feet in a squat, the trunk forward, a hand still on the floor. */
  const SQUAT = state({
    phi: 30, hips: [0, ank + 0.46 * L, hzSit + 0.42 * L], pelvis: [0, 0, 0], spine: [18, 0, 0], chest: 2, neck: [-8, 0, 0], head: [-10, 0, 0],
    feet: [[hipX * 1.5, ank, hzSit + 0.5 * L, 0, 12, 1], [hipX * 1.5, ank, hzSit + 0.48 * L, 0, 14, 1]],
    arms: [{ out: 18, fwd: 40, elbow: 24, in: 20, hang: 1, curl: -60 }, { out: 22, fwd: 30, elbow: 30, in: 20, hang: 1, curl: -50 }],
    hands: [[0.8, 0.22, HAND_H, hzSit + 0.78 * L], [0, 0, 0, 0]],
    kneeOut: 10,
  });
  /** Going down: the knees give, the trunk tips back, the arms flung up (the Gleaner rears). */
  const BUCKLE_ARMS = [{ out: 44, fwd: 76, elbow: 30, in: 40, hang: 1, curl: 20 }, { out: 38, fwd: 92, elbow: 24, in: 40, hang: 1, curl: 20 }];
  const BUCKLE = state({
    phi: quad ? -10 : -18, hips: [0, Y0 - (quad ? 0.22 : 0.12) * L, -0.12 * L],
    pelvis: quad ? [40, 0, 0] : [0, 0, 0], spine: [-6, 0, 0], neck: [12, 0, 0], head: [14, 0, 0],
    feet: [[pos.stance * hipX, ank, 0.04 * L, -10, pos.toeOut, 1], [pos.stance * hipX, ank, 0.12 * L, -24, pos.toeOut, 1]],
    arms: BUCKLE_ARMS,
    jaw: 0.35,
  });
  /** The moment the back hits: the arms still up. */
  const IMPACT = state({
    phi: -88, hips: [0, trunkR, quad ? -0.35 * L : hzLie], pelvis: [0, 0, 0], spine: [-4, 0, 0], neck: [-10, 4, 0], head: [-14, 8, 4],
    feet: quad
      ? [[hipX * 1.6, ank + 0.12, 0.2 * L, 0, 16, 1], [hipX * 1.6, ank + 0.18, 0.14 * L, 0, 22, 1]]
      : [[hipX * 1.3, ank + 0.06, hzLie + 0.96 * L, -40, 20, 0], [hipX * 1.3, ank + 0.14, hzLie + 0.94 * L, -30, 20, 0]],
    arms: [{ out: 52, fwd: 110, elbow: 30, in: 40, hang: 0, curl: 10 }, { out: 46, fwd: 120, elbow: 26, in: 40, hang: 0, curl: 10 }],
    jaw: 0.5, down: 1,
  });

  /** A floor clip: a timeline of states, offsets after (`extra(t)`, st already filled), then solved and placed. */
  function floorClip(name, n, keys, opts = {}, extra = null) {
    const T = sec(n), line = timeline(keys);
    add({
      name, loop: !!opts.loop, duration: T, marks: { end: T, ...(opts.marks || {}) }, snaps: opts.snaps || [],
      sample(t, pose) {
        line(t, cur);
        apply(cur);
        if (extra) extra(t, T);
        finish(st, pose);
        return place(pose, cur);
      },
    });
  }

  // fall (0.6 s): knocked down onto its back. The Laid-Out goes over stiff, like a board: straight
  // legs pivoting back over the heels, faster and faster, the feet slipping forward as it goes.
  const impactPulse = (t) => {
    st.act[A.impact] = pulse(t, sec(24), sec(26), sec(27), sec(34));
  };
  if (variant === "laidout") {
    const n = F.fall, T = sec(n), hit = 26, d = Y0 - ank - 0.012;
    const PLANK = state({ spine: [-4, 0, 0], neck: [14, 0, 0], head: [16, 0, 0], arms: BUCKLE_ARMS, jaw: 0.35 });
    const LAND = state({
      phi: -88, hips: [0, trunkR, 0.4 - d], pelvis: [0, 0, 0], spine: [-4, 0, 0], neck: [-6, 4, 0], head: [-10, 8, 4],
      feet: [[hipX * 1.1, ank + 0.02, 0.4, -70, 10, 0], [hipX * 1.1, ank + 0.04, 0.4, -64, 12, 0]],
      arms: [{ out: 52, fwd: 110, elbow: 30, in: 40, hang: 0, curl: 10 }, { out: 46, fwd: 120, elbow: 26, in: 40, hang: 0, curl: 10 }],
      jaw: 0.5, down: 1,
    });
    const after = timeline([[hit, LAND], [n, LIE]]);
    add({
      name: "fall", loop: false, duration: T, marks: { end: T, ground: sec(hit) }, snaps: [[sec(22), sec(28)]],
      sample(t, pose) {
        if (t >= sec(hit)) after(t, cur);
        else {
          const u = t / sec(hit), w = smooth(u / 0.5);
          for (let k = 0; k < S.n; k++) cur[k] = STAND[k] + (PLANK[k] - STAND[k]) * w;
          // Tipping: a shove, then gravity; the feet slide out late.
          const deg = 88 * (0.2 * u + 0.8 * u * u), a = deg * DEG, fz = 0.4 * u * u * u;
          cur[S.phi] = -deg;
          cur[S.hx] = 0; cur[S.hy] = ank + d * Math.cos(a); cur[S.hz] = fz - d * Math.sin(a);
          for (let i = 0; i < 2; i++) {
            const o = S.foot + i * FOOT_N;
            cur[o + 1] = ank; cur[o + 2] = fz; cur[o + 3] = -Math.min(deg, 70) * (i ? 0.85 : 0.95); cur[o + 5] = 0;
          }
          cur[S.down] = 0;
        }
        apply(cur);
        impactPulse(t);
        finish(st, pose);
        return place(pose, cur);
      },
    });
  } else floorClip("fall", F.fall, [[0, STAND], [10, BUCKLE], [26, IMPACT, (u) => u * u], [F.fall, LIE]], { marks: { ground: sec(26) }, snaps: [[sec(22), sec(28)]] }, impactPulse);

  // down (loop): lying there, the chest heaving now and then, a hand and the head twitching.
  floorClip("down", F.down, [[0, LIE]], { loop: true }, (t, T) => {
    const u = t / T, th = TAU * u;
    st.spine[0] -= 2.5 * (0.5 - 0.5 * Math.cos(2 * th));
    st.head[2] += 5 * pulse(u, 0.4, 0.44, 0.5, 0.6);
    st.arm[1].hand[2] += 30 * pulse(u, 0.7, 0.72, 0.74, 0.8);
    st.foot[0].pitch += 10 * pulse(u, 0.2, 0.23, 0.25, 0.32);
    st.jaw += 0.15 * pulse(u, 0.42, 0.45, 0.5, 0.58);
  });

  // getUp (armoured): sits up, draws its feet in, gets over them and stands.
  {
    const n = F.getUp;
    const keys = quad
      ? [[0, LIE], [Math.round(n * 0.3), SIT], [Math.round(n * 0.62), TUCK], [n, STAND]]
      : [[0, LIE], [Math.round(n * 0.3), SIT], [Math.round(n * 0.5), TUCK], [Math.round(n * 0.76), SQUAT], [n, STAND]];
    floorClip("getUp", n, keys, { marks: { getUp: 0, up: sec(Math.round(n * 0.76)) } });
  }

  // sleep (loop): lying still, a slow rise of the chest.
  floorClip("sleep", 240, [[0, SLEEP]], { loop: true }, (t, T) => {
    const b = 0.5 - 0.5 * Math.cos((TAU * 2 * t) / T);
    st.spine[0] -= 2.2 * b; st.chest[0] -= 1.5 * b;
    for (let i = 0; i < 2; i++) st.arm[i].shrug += 2 * b;
  });

  // wake (1.2 s): the head comes up first, then it sits up and gets to its feet.
  {
    const n = F.wake;
    const keys = quad
      ? [[0, SLEEP], [10, SLEEP], [Math.round(n * 0.4), SIT], [Math.round(n * 0.7), TUCK], [n, STAND]]
      : [[0, SLEEP], [10, SLEEP], [Math.round(n * 0.38), SIT], [Math.round(n * 0.56), TUCK], [Math.round(n * 0.8), SQUAT], [n, STAND]];
    floorClip("wake", n, keys, { marks: { up: sec(Math.round(n * 0.8)) } }, (t) => {
      const h = pulse(t, 0, sec(8), sec(10), sec(20));
      st.neck[0] += 18 * h; st.head[0] += 12 * h;
      st.jaw += 0.25 * h;
    });
  }

  // collapse (1.5 s): laid to rest. The head drops, the knees give, it sits down heavily, tips
  // back and lies still; the pips go out (act dark). The Gleaner folds down onto its belly.
  {
    const n = F.collapse;
    const SAG = quad
      ? state({ hips: [0, Y0 - 0.46 * L, -0.04 * L], pelvis: [70, 0, 0], spine: [20, 0, 0], neck: [-14, 0, 0], head: [10, 10, 14], hands: [[1, HX + 0.04, HAND_H, HZ + 0.06], [1, HX + 0.02, HAND_H, HZ]], arms: [{ curl: -62 }, { curl: -62 }], jaw: 0.3 })
      : state({
        hips: [0, Y0 - 0.08 * L, -0.02 * L], spine: [pos.spine + 12, 0, 0], neck: [pos.neck + 20, 0, 0], head: [pos.head + 22, 10, 12],
        arms: [{ out: 3, fwd: 4, elbow: 6, in: 10, hang: 1, curl: -10 }, { out: 3, fwd: 2, elbow: 6, in: 10, hang: 1, curl: -10 }], jaw: 0.3,
      });
    const SITDOWN = state({
      phi: 14, hips: [0, trunkR + 0.03, hzSit * 0.75], pelvis: [0, 0, 0], spine: [16, 0, 0], neck: [26, 0, 0], head: [20, 14, 14],
      feet: [[hipX * 1.6, ank, hzSit * 0.75 + 0.6 * L, -20, 20, 0.5], [hipX * 1.5, ank, hzSit * 0.75 + 0.66 * L, -30, 26, 0.5]],
      arms: [{ out: 8, fwd: 10, elbow: 10, in: 20, hang: 1, curl: -10 }, { out: 10, fwd: 6, elbow: 14, in: 20, hang: 1, curl: -10 }],
      kneeOut: 16, jaw: 0.35, down: 0.5,
    });
    const REST = quad
      ? state({
        // Face down, sprawled, the head turned to the side.
        phi: 86, hips: [0, trunkR, -0.25 * L], pelvis: [0, 0, 0], spine: [4, 0, 0], neck: [-10, 30, 0], head: [-12, 34, -10],
        feet: [[hipX * 1.8, 0.12, -0.25 * L - 1.0 * L, 66, 20, 0], [hipX * 1.6, 0.12, -0.25 * L - 0.98 * L, 62, 26, 0]],
        // Tipped face down, "forward" is into the floor: one arm flung out ahead, one along its side.
        arms: [{ out: 46, fwd: 168, elbow: 24, in: 0, hang: 0, curl: -20 }, { out: 18, fwd: 8, elbow: 20, in: 0, hang: 0, curl: -30 }],
        jaw: 0.35, down: 1,
      })
      : state({
        phi: -90, hips: [0, trunkR, hzLie * 0.85], pelvis: [0, 0, 0], spine: [0, 0, 0], neck: [-2, 22, 0], head: [-4, 28, 12],
        feet: [[hipX * 1.4, ank, hzLie * 0.85 + 0.96 * L, -58, 32, 0], [hipX * 1.3, ank, hzLie * 0.85 + 0.95 * L, -64, 26, 0]],
        // The hands come to rest on the belly.
        arms: [{ out: 14, fwd: 34, elbow: 84, in: 80, hang: 0, curl: -10 }, { out: 12, fwd: 30, elbow: 92, in: 84, hang: 0, curl: -10 }],
        jaw: 0.35, down: 1,
      });
    const keys = quad
      ? [[0, STAND], [Math.round(n * 0.25), SAG], [Math.round(n * 0.62), REST, (u) => u * u], [n, REST]]
      : [[0, STAND], [Math.round(n * 0.2), SAG], [Math.round(n * 0.48), SITDOWN, (u) => u * u * (3 - 2 * u)], [Math.round(n * 0.84), REST, (u) => u * u], [n, REST]];
    floorClip("collapse", n, keys, { marks: { ground: sec(Math.round(n * 0.84)), out: sec(n) } }, (t, T) => {
      st.act[A.dark] = smooth((t - T * 0.5) / (T * 0.42));
    });
  }

  // climb (fence, 0.8 m; Laid-Out 2.0 s, Thresher 2.5 s, Gleaner 0.8 s): the fence is just in
  // front of the root; the clip ends with the body past it by the foe's half-width + 0.05 (where
  // the sim puts the root when it finishes).
  {
    const n = F.climbFence, hw = foe.halfWidth + 0.05, RAIL = 0.8, fr = (k) => Math.round(n * k);
    const ARMS_RAIL = [{ out: 20, fwd: 70, elbow: 30, in: 30, hang: 1, curl: -60 }, { out: 20, fwd: 70, elbow: 30, in: 30, hang: 1, curl: -60 }];
    const onRail = (w, x = 0.2, z = -0.02) => [[w, x, RAIL + HAND_H, z], [w, x, RAIL + HAND_H, z]];
    const END = state(quad ? { hips: [0, Y0 - pos.crouch * L, hw], hands: [[1, HX, HAND_H, HZ + hw], [1, HX, HAND_H, HZ + hw]], arms: [{ curl: -62 }, { curl: -62 }], feet: [[pos.stance * hipX, ank, hw], [pos.stance * hipX, ank, hw]] }
      : { hips: [0, Y0 - pos.crouch * L, hw], feet: [[pos.stance * hipX, ank, hw], [pos.stance * hipX, ank, hw]] });
    let keys;
    if (quad) {
      // A quick vault: hands on the rail, a spring over with the legs tucked, down on all fours.
      const G0 = state({ hips: [0, Y0 - pos.crouch * L, -0.22], pelvis: [34, 0, 0], spine: [12, 0, 0], neck: [-14, 0, 0], head: [-20, 0, 0], hands: onRail(1, HX, 0.02), arms: ARMS_RAIL, feet: [[pos.stance * hipX, ank, -0.24], [pos.stance * hipX, ank, -0.2]] });
      const G1 = state({ phi: 10, hips: [0, RAIL + 0.3, -0.02], pelvis: [60, 0, 0], neck: [-30, 0, 0], head: [-30, 0, 0], hands: onRail(1, HX, 0.02), arms: ARMS_RAIL, feet: [[hipX * 1.3, RAIL + 0.06, -0.12, 30, 10, 0], [hipX * 1.3, RAIL + 0.1, -0.08, 34, 10, 0]] });
      const G2 = state({ phi: 14, hips: [0, RAIL + 0.08, 0.3], pelvis: [60, 0, 0], neck: [-40, 0, 0], head: [-30, 0, 0], hands: [[1, HX, HAND_H, 0.72], [1, HX, HAND_H, 0.66]], feet: [[hipX * 1.3, RAIL - 0.06, 0.12, 20, 10, 0], [hipX * 1.3, RAIL - 0.02, 0.16, 20, 10, 0]] });
      const GL = state({ hips: [0, Y0 - pos.crouch * L, -0.1], pelvis: [50, 0, 0], neck: [-30, 0, 0], hands: [[1, HX, 0.5, 0.42], [1, HX, 0.46, 0.4]], arms: ARMS_RAIL, feet: [[pos.stance * hipX, ank, -0.12], [pos.stance * hipX, ank, -0.08]] });
      // Landing: the feet swing down under it before they reach forward (never through the hips).
      const G3 = state({ phi: 6, hips: [0, RAIL - 0.04, hw - 0.06], pelvis: [62, 0, 0], neck: [-40, 0, 0], head: [-32, 0, 0], hands: [[1, HX, HAND_H, hw + 0.5], [1, HX, HAND_H, hw + 0.46]], feet: [[pos.stance * hipX, 0.22, 0.2, 20, 10, 1], [pos.stance * hipX, 0.26, 0.24, 20, 10, 1]] });
      keys = [[0, STAND], [fr(0.12), GL], [fr(0.26), G0], [fr(0.44), G1], [fr(0.62), G2], [fr(0.76), G3], [fr(0.92), END], [n, END]];
    } else if (heavy) {
      // Too short to step over: the belly over the rail, the legs hauled after, a slide down.
      const T0 = state({ hips: [0, Y0 - pos.crouch * L, -0.32], hands: onRail(1, 0.24), arms: ARMS_RAIL, feet: [[pos.stance * hipX, ank, -0.34], [pos.stance * hipX, ank, -0.3]] });
      const T1 = state({ phi: 62, hips: [0, RAIL + 0.14, -0.16], spine: [10, 0, 0], neck: [-20, 0, 0], head: [-16, 0, 0], hands: onRail(1, 0.26, 0.04), arms: ARMS_RAIL, feet: [[hipX * 1.2, 0.3, -0.5, 30, 10, 0], [hipX * 1.2, 0.36, -0.46, 30, 10, 0]], jaw: 0.3 });
      const T2 = state({ phi: 82, hips: [0, RAIL + 0.2, 0.06], spine: [16, 0, 0], neck: [-30, 0, 0], head: [-20, 0, 0], hands: [[1, 0.24, HAND_H, 0.5], [1, 0.24, HAND_H, 0.46]], arms: [{ out: 20, fwd: 80, elbow: 10, hang: 1 }, { out: 20, fwd: 80, elbow: 10, hang: 1 }], feet: [[hipX * 1.2, RAIL + 0.16, -0.3, 40, 10, 0], [hipX * 1.2, RAIL + 0.24, -0.24, 40, 10, 0]], jaw: 0.2 });
      const T3 = state({ phi: 46, hips: [0, RAIL - 0.02, hw - 0.06], spine: [16, 0, 0], neck: [-20, 0, 0], head: [-10, 0, 0], hands: [[0.6, 0.24, HAND_H, hw + 0.34], [0.6, 0.24, HAND_H, hw + 0.3]], feet: [[hipX * 1.2, RAIL + 0.04, 0.0, 20, 10, 0], [hipX * 1.3, 0.24, hw - 0.04, 0, 10, 1]] });
      const T4 = state({ phi: 12, hips: [0, Y0 - 0.16 * L, hw], feet: [[pos.stance * hipX, ank, hw + 0.04], [pos.stance * hipX, ank, hw - 0.02]], arms: [{ out: 22, fwd: 30, elbow: 30, hang: 1 }, { out: 22, fwd: 24, elbow: 30, hang: 1 }] });
      keys = [[0, T0], [fr(0.3), T1], [fr(0.5), T2], [fr(0.7), T3], [fr(0.86), T4], [n, END]];
    } else {
      // A stiff step over: hands on the rail, the left foot up onto it, up and over, the right
      // leg swung across and down, then the left after it.
      const C0 = state({ hips: [0, Y0 - pos.crouch * L, -0.26], hands: onRail(1), arms: ARMS_RAIL, feet: [[pos.stance * hipX, ank, -0.28], [pos.stance * hipX, ank, -0.24]] });
      const C1 = state({ phi: 10, hips: [0, Y0 + 0.12, -0.14], hands: onRail(1, 0.22, 0.0), arms: ARMS_RAIL, feet: [[0.1, RAIL + ank + 0.01, -0.05, 0, 20, 1], [pos.stance * hipX, ank, -0.26, 20, 4, 1]], jaw: 0.2 });
      const C2 = state({ phi: 26, hips: [0, Y0 + 0.36, 0.0], spine: [6, 0, 0], neck: [-6, 0, 0], head: [-8, 0, 0], hands: onRail(1, 0.24, 0.04), arms: ARMS_RAIL, feet: [[0.1, RAIL + ank + 0.01, -0.05, 0, 20, 1], [hipX * 1.4, RAIL + 0.16, 0.14, 10, 30, 0]], jaw: 0.25 });
      const C3 = state({ phi: 10, hips: [0, Y0 - 0.02, 0.18], hands: onRail(0.6, 0.24, 0.02), arms: ARMS_RAIL, feet: [[0.1, RAIL + ank + 0.01, -0.05, 30, 20, 1], [pos.stance * hipX, ank, hw + 0.02, 0, 6, 1]] });
      const C4 = state({ phi: 6, hips: [0, Y0 - 0.06 * L, hw - 0.04], feet: [[pos.stance * hipX, ank + 0.06, hw - 0.12, 10, 6, 1], [pos.stance * hipX, ank, hw + 0.02, 0, 6, 1]], arms: [{ out: 16, fwd: 20, elbow: 16, hang: 1 }, { out: 16, fwd: 14, elbow: 16, hang: 1 }] });
      keys = [[0, C0], [fr(0.26), C1], [fr(0.46), C2], [fr(0.66), C3], [fr(0.84), C4], [n, END]];
    }
    // The Gleaner's vault is a spring: over the rail in a quarter of a second (a snap on purpose).
    floorClip("climb", n, keys, { marks: { over: sec(fr(0.5)), down: sec(fr(0.85)) }, snaps: quad ? [[sec(fr(0.26)), sec(fr(0.62))]] : [] });
  }

  // cheer: they do not cheer; a slow groan with the arms lifted (the built-in cheer's arm swing
  // does not suit the Gleaner's folded trunk).
  const CHEER = 1.4;
  add({
    name: "cheer", loop: false, duration: CHEER, marks: { end: CHEER },
    fill(t) {
      const u = t / CHEER;
      base();
      const back = pulse(u, 0, 0.25, 0.75, 1), gape = pulse(u, 0.22, 0.36, 0.7, 0.9), lift = pulse(u, 0.1, 0.35, 0.65, 0.95);
      st.neck[0] -= 12 * back; st.head[0] -= 24 * back; st.chest[0] -= 4 * back;
      st.act[A.gape] = gape;
      st.jaw = gape;
      if (quad) {
        st.pelvis[0] -= 10 * back;
        plantHands(1);
      } else for (let i = 0; i < 2; i++) {
        st.arm[i].fwd += 25 * lift; st.arm[i].out += 10 * lift; st.arm[i].elbow += 20 * lift; st.arm[i].shrug += 8 * lift;
      }
    },
  });

  return clips;
}
