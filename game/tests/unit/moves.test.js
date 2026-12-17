// Stook's moves (web/js/chars/moves.js; the combat contract §2.1 and §8.1), on his real model
// (stook.glb, parsed with three.js in node; skipped when it is not baked):
//   - every clip of §2.1 is there, as long as play/frames.js HERO_FRAMES says, with its marks
//     where the sim's are (±1/120 s); the loops' lengths; the signature (about 4.4 s, its peak on
//     the burst, reach 0.6);
//   - clean poses: finite, unit quaternions; a sole on the floor where he stands (the sim's rise
//     added where he hangs on the staff), none under it; no joint under the floor lying down;
//   - no arm bone turns more than 15° (8° about itself) a frame in the chest's frame outside the
//     clip's snaps, the signature included; inside them, the staff reaches (draw, draw-strike,
//     stow, plant, lamp) and the drops' let-go stay under 60° (40° about itself);
//   - the combat clips start within 3° per arm bone of the guard;
//   - the parry's staff lies crosswise (within 10° of square to his facing), rising 25–45° to his
//     left so the side camera sees it, by frame 3 and holds there to frame 9; the
//     jab's head end is 1.25 m ahead of him at frame 8, still going forward; the lamp's wick end
//     is at the lamp (1.95 m) when it is lit;
//   - carried (the `staff` layer) over idle, walk, sneak, jump, fall, land, hurt and hit, both
//     fists stay on the grips (2 cm) and the staff 3 cm clear of the skull;
//   - posted: the nape on the hook's throat (1 cm) through the loop, NUMBERS.hide.postRise =
//     fit.rise ± 0.5 cm, the toe tips 8 cm and the heels 15 cm above the ground;
//   - knocked: a slung staff 2 cm off the ground, a held one never under it.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createAnimator } from "../../web/js/chars/animator.js";
import { figureFromModel } from "../../web/js/chars/cast.js";
import { A, B, BONES, makeClips, makeFK, makePose, poseFK, soleLow } from "../../web/js/chars/clips.js";
import { PROFILES } from "../../web/js/chars/profiles.js";
import { DEG, qangle } from "../../web/js/chars/quat.js";
import { STAFF, postFit } from "../../web/js/chars/staff.js";
import { HERO_FRAMES, HERO_TIMERS } from "../../web/js/play/frames.js";
import { NUMBERS } from "../../web/js/play/rules.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../web/assets/characters");
const skip = existsSync(join(DIR, "stook.glb")) ? false : "stook.glb is not baked";

/** The clips the game plays for hero actions (clip → HERO_FRAMES action). */
const ACTIONS = {
  draw: "draw", drawStrike: "drawStrike", stow: "stow", jab: "jab", sweep: "sweep", crook: "crook", pin: "pin", dodge: "dodge", parry: "parry", parried: "parried",
  plant: "plantStowed", plantDrawn: "plantDrawn", climb: "climb", climbPost: "climbPost", hook: "hook", drop: "drop", dropDrawn: "dropDrawn", dropPost: "dropPost", pull: "pull", leap: "leap", postStrike: "postStrike",
  hit: "hit", knocked: "knocked", roll: "roll", shake: "shake", lightLamp: "lightLamp", heap: "heap", relight: "relight",
};
/** The loops and their lengths (s). */
const LOOPS = { guard: 2.4, posted: 6, grabbed: 0.8, lift: 1 };
/** Every clip of §2.1. */
const MOVES = [...Object.keys(ACTIONS), ...Object.keys(LOOPS), "signature"];

let stookP = null;
/** Stook's figure, animator and clip set (the animator's, built again to sample without it). */
function stook() {
  stookP ??= (async () => {
    const buf = readFileSync(join(DIR, "stook.glb"));
    const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
    const fig = figureFromModel("stook", { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} });
    const anim = createAnimator(fig, PROFILES.hero);
    return { fig, anim, rig: anim.rig, set: makeClips(anim.rig, PROFILES.hero, fig.head) };
  })();
  return stookP;
}

const smooth = (t) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));
/** How high the sim has raised his root at frame f of a clip that hangs on the staff (contract §2.1). */
function rise(name, f) {
  const R = NUMBERS.hide.postRise, a = ACTIONS[name], m = HERO_FRAMES[a]?.marks || {};
  switch (name) {
    case "climb": return R * smooth((f - HERO_TIMERS.climbRise[0]) / (HERO_TIMERS.climbRise[1] - HERO_TIMERS.climbRise[0]));
    case "climbPost": return R * smooth((f - HERO_TIMERS.climbPostRise[0]) / (HERO_TIMERS.climbPostRise[1] - HERO_TIMERS.climbPostRise[0]));
    case "hook": case "posted": return R;
    case "drop": case "dropDrawn": case "dropPost": return f < m.unhook ? R : R * (1 - smooth((f - m.unhook) / (m.ground - m.unhook)));
    case "postStrike": return f <= m.burst ? R : R * (1 - smooth((f - m.burst) / (m.ground - m.burst)));
    default: return 0;
  }
}
/** Frames where his feet may leave the floor: [from, to] (he hangs on the staff, leaps or hops). */
function airborne(name) {
  const m = (a) => HERO_FRAMES[a].marks;
  switch (name) {
    case "climb": return [m("climb").feetOff, Infinity];
    case "climbPost": return [m("climbPost").feetOff, Infinity];
    case "hook": case "posted": return [-Infinity, Infinity];
    case "drop": case "dropDrawn": return [-Infinity, m(name).ground + 2];
    case "dropPost": return [-Infinity, m("dropPost").ground + 2];
    case "leap": return [-Infinity, m("leap").land + 2];
    case "dodge": return [5, 19]; // a hop back through the i-frames (4–18)
    case "postStrike": return [-Infinity, m("postStrike").ground + 2];
    case "signature": return [39 + m("climb").feetOff, 39 + 33 + 15 + 75 + m("postStrike").ground + 2];
    default: return null;
  }
}
/** Clips he lies or folds up on the floor in (no joint under it). */
const LYING = new Set(["knocked", "roll", "heap", "relight"]);
/** A step from t0 to t1 inside one of the clip's snaps (cuts the arms may take at once). */
const inSnap = (clip, t1) => (clip.snaps || []).some(([a, b]) => t1 >= a - 1e-9 && t1 <= b + 1e-9);
const frames = (clip) => Math.round(clip.duration * 60);

// ---- quaternion and vector helpers (test side) ------------------------------------------------
const qinv = (q) => [-q[0], -q[1], -q[2], q[3]];
const qm = (a, b) => [
  a[3] * b[0] + a[0] * b[3] + a[1] * b[2] - a[2] * b[1], a[3] * b[1] - a[0] * b[2] + a[1] * b[3] + a[2] * b[0],
  a[3] * b[2] + a[0] * b[1] - a[1] * b[0] + a[2] * b[3], a[3] * b[3] - a[0] * b[0] - a[1] * b[1] - a[2] * b[2],
];
const vrot = (q, v) => {
  const [x, y, z, w] = q, tx = 2 * (y * v[2] - z * v[1]), ty = 2 * (z * v[0] - x * v[2]), tz = 2 * (x * v[1] - y * v[0]);
  return [v[0] + w * tx + y * tz - z * ty, v[1] + w * ty + z * tx - x * tz, v[2] + w * tz + x * ty - y * tx];
};
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a, b, k = 1) => [a[0] + k * b[0], a[1] + k * b[1], a[2] + k * b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const norm = (a) => {
  const l = Math.hypot(...a);
  return [a[0] / l, a[1] / l, a[2] / l];
};

/** The fists' grip points (root space) after poseFK: the held socket on the right hand, mirrored on the left. */
function fists(fig, fk) {
  const h = fig.info.sockets.held.position;
  return [
    add(fk.pos[B.LeftHand], vrot(fk.rot[B.LeftHand], [-h[0], h[1], h[2]])),
    add(fk.pos[B.RightHand], vrot(fk.rot[B.RightHand], h)),
  ];
}
/** The staff held in both fists: the rear grip (right fist), its direction toward the head end, and the head end. */
function heldStaff(fig, fk) {
  const [l, r] = fists(fig, fk), d = norm(sub(l, r));
  return { rear: r, dir: d, head: add(r, d, STAFF.length - STAFF.grips.rear), gap: Math.hypot(...sub(l, r)) };
}

// ---- timing --------------------------------------------------------------------------------------

test("moves: every clip of §2.1 is there, as long as HERO_FRAMES says, its marks on the sim's frames", { skip }, async () => {
  const { anim } = await stook();
  const tol = 1 / 120 + 1e-9;
  for (const name of MOVES) assert.ok(anim.clips.includes(name), `${name} is a hero clip`);
  for (const [name, action] of Object.entries(ACTIONS)) {
    const c = anim.info(name), a = HERO_FRAMES[action];
    assert.ok(!c.loop, `${name} plays once`);
    assert.ok(Math.abs(c.duration - a.total / 60) <= tol, `${name}: ${(c.duration * 60).toFixed(1)} frames (${action}: ${a.total})`);
    for (const [m, f] of Object.entries(a.marks || {})) assert.ok(Math.abs(c.marks[m] - f / 60) <= tol, `${name}: mark ${m} at ${(c.marks[m] * 60).toFixed(1)} (${f})`);
    for (const [w, [f]] of Object.entries(a.windows || {})) assert.ok(Math.abs(c.marks[w] - f / 60) <= tol, `${name}: window ${w} from ${(c.marks[w] * 60).toFixed(1)} (${f})`);
    assert.ok(Array.isArray(c.snaps) && c.snaps.every(([s, e]) => s >= 0 && e <= c.duration + tol && s <= e), `${name}: snaps inside the clip`);
  }
  for (const [name, secs] of Object.entries(LOOPS)) {
    const c = anim.info(name);
    assert.ok(c.loop && Math.abs(c.duration - secs) <= tol, `${name}: a ${secs} s loop (${c.duration})`);
  }
  // The signature: Stand Post into Strike a Light, its peak where the light bursts.
  const sig = anim.info("signature");
  assert.ok(Math.abs(sig.duration - 4.4) <= 0.1 && sig.reach === 0.6, `signature: ${sig.duration.toFixed(2)} s, reach ${sig.reach}`);
  let burst = null;
  for (let f = 0; f <= frames(sig) && burst === null; f++) if (anim.pose("signature", f / 60).act[A.burst] >= 0.5) burst = f / 60;
  assert.ok(burst !== null && Math.abs(burst - sig.marks.peak) <= 3 / 60, `its peak (${sig.marks.peak.toFixed(3)} s) is the burst (${burst?.toFixed(3)} s)`);
});

// ---- clean poses ---------------------------------------------------------------------------------

test("moves: clean poses; a sole on the floor where he stands, none under it, no joint under it lying down", { skip }, async () => {
  const { rig, set } = await stook();
  const pose = makePose(), fk = makeFK(), fails = [];
  for (const name of MOVES) {
    const c = set.get(name), n = frames(c), air = airborne(name);
    let low = Infinity, high = -Infinity, joint = Infinity, where = "";
    for (let f = 0; f <= n; f++) {
      set.sample(name, Math.min(c.duration, f / 60), pose);
      if (!pose.hips.every(Number.isFinite)) fails.push(`${name}@${f}: hips`);
      for (let k = 0; k < BONES.length; k++) {
        const q = pose.q[k];
        if (!q.every(Number.isFinite) || Math.abs(Math.hypot(...q) - 1) > 1e-6) fails.push(`${name}@${f}: ${BONES[k]}`);
      }
      if (!pose.act.every(Number.isFinite)) fails.push(`${name}@${f}: act`);
      poseFK(rig, pose, fk);
      const r = rise(name, f), s = Math.min(soleLow(rig, fk, 0), soleLow(rig, fk, 1)) + r;
      low = Math.min(low, s);
      if (!(air && f >= air[0] && f <= air[1]) && !LYING.has(name) && s > high) {
        high = s;
        where = `@${f}`;
      }
      if (LYING.has(name)) for (let k = 0; k < BONES.length; k++) joint = Math.min(joint, fk.pos[k][1]);
    }
    if (low < -0.004) fails.push(`${name}: a sole ${(low * 100).toFixed(1)} cm under the floor`);
    if (high > 0.03) fails.push(`${name}: both feet ${(high * 100).toFixed(1)} cm off the floor ${where}`);
    if (joint < 0) fails.push(`${name}: a joint ${(joint * 100).toFixed(1)} cm under the floor`);
  }
  assert.deepEqual(fails, []);
});

/**
 * The worst per-frame turn and twist (degrees) of his arm bones in his chest's frame through a
 * clip, inside its snaps (`snap: true`) or outside them: { turn, twist, at, atTw }.
 */
function armWorst(rig, set, name, snap) {
  const MEASURED = ["Arm", "ForeArm", "Hand"].flatMap((b) => ["Left" + b, "Right" + b]);
  // Each bone's own axis (toward its child joint; the hand's along the forearm).
  const axis = MEASURED.map((n) => norm(rig.off[n.endsWith("Hand") ? B[n] : B[n] + 1]));
  const pose = makePose(), fk = makeFK(), c = set.get(name), n = frames(c);
  let prev = null, turn = 0, twist = 0, at = "", atTw = "";
  for (let f = 0; f <= n; f++) {
    const t = c.loop ? (f % n) / 60 : f / 60;
    set.sample(name, t, pose);
    poseFK(rig, pose, fk);
    const chest = qinv(fk.rot[B.Spine2]), cur = MEASURED.map((b) => qm(chest, fk.rot[B[b]]));
    if (prev && inSnap(c, f / 60) === snap) {
      MEASURED.forEach((b, k) => {
        const a = qangle(prev[k], cur[k]) / DEG, d = qm(qinv(prev[k]), cur[k]);
        let w = Math.abs(2 * Math.atan2(dot(d, axis[k]), d[3])) / DEG;
        if (w > 180) w = 360 - w;
        if (a > turn) [turn, at] = [a, `${b}@${f}`];
        if (w > twist) [twist, atTw] = [w, `${b}@${f}`];
      });
    }
    prev = cur;
  }
  return { turn, twist, at, atTw };
}

test("moves: no arm bone turns more than 15° (8° about itself) a frame in his chest's frame outside the snaps, the signature included", { skip }, async () => {
  const { rig, set } = await stook();
  const fails = [];
  for (const name of MOVES) {
    const { turn, twist, at, atTw } = armWorst(rig, set, name, false);
    if (turn > 15 || twist > 8) fails.push(`${name}: ${turn.toFixed(1)}° (${at}), twist ${twist.toFixed(1)}° (${atTw})`);
  }
  assert.deepEqual(fails, []);
});

test("moves: the reaches for the slung staff and the hand-overs on the post turn no arm bone 60° (40° about itself) a frame, even inside the snaps", { skip }, async () => {
  // The reach is an even slerp from the standing arm to the grab and the let-go a fixed-end slerp
  // to the next pose, so no bone takes the long way round (the IK reach flipped the upper arm
  // about 150° in a frame; the drawn drop swung 140° into the guard).
  const { rig, set } = await stook();
  const fails = [];
  for (const name of ["draw", "drawStrike", "stow", "plant", "lightLamp", "drop", "dropDrawn", "dropPost"]) {
    const { turn, twist, at, atTw } = armWorst(rig, set, name, true);
    if (turn > 60 || twist > 40) fails.push(`${name}: ${turn.toFixed(1)}° (${at}), twist ${twist.toFixed(1)}° (${atTw})`);
  }
  assert.deepEqual(fails, []);
});

test("moves: the combat clips start within 3° per arm bone of the guard", { skip }, async () => {
  const { set } = await stook();
  const ARMS = ["Shoulder", "Arm", "ForeArm", "Hand"].flatMap((b) => ["Left" + b, "Right" + b]).map((n) => B[n]);
  const guard = makePose(), pose = makePose(), fails = [];
  set.sample("guard", 0, guard);
  for (const name of ["jab", "sweep", "crook", "pin", "parry"]) {
    set.sample(name, 0, pose);
    for (const k of ARMS) {
      const d = qangle(guard.q[k], pose.q[k]) / DEG;
      if (d > 3) fails.push(`${name}: ${BONES[k]} ${d.toFixed(1)}° from the guard`);
    }
  }
  assert.deepEqual(fails, []);
});

// ---- the staff in his hands ----------------------------------------------------------------------

test("moves: the parry lies the staff crosswise and rising by frame 3 and holds it to 9; the jab's head end is 1.25 m ahead at 8; the lamp is lit at 1.95 m", { skip }, async () => {
  const { fig, rig, set } = await stook();
  const pose = makePose(), fk = makeFK();
  const at = (name, f) => {
    set.sample(name, f / 60, pose);
    poseFK(rig, pose, fk);
    return heldStaff(fig, fk);
  };
  for (let f = 3; f <= 9; f++) {
    // Crosswise: square to his facing (within 10° of his frontal plane), rising from his right hip
    // to over his left shoulder, so from the side camera (which looks along his x) it spans most
    // of a metre up and down instead of showing its end (review B-R6).
    const s = at("parry", f), across = Math.asin(Math.min(1, Math.abs(s.dir[2]))) / DEG, rise = Math.asin(s.dir[1]) / DEG;
    assert.ok(across <= 10, `parry @${f}: ${across.toFixed(1)}° from crosswise`);
    assert.ok(rise >= 25 && rise <= 45 && s.dir[0] > 0, `parry @${f}: it rises ${rise.toFixed(1)}° toward his left`);
    assert.ok(STAFF.length * s.dir[1] >= 0.75, `parry @${f}: seen side-on it spans ${(STAFF.length * s.dir[1]).toFixed(2)} m up and down`);
    assert.ok(Math.abs(s.gap - (STAFF.grips.front - STAFF.grips.rear)) < 0.02, `parry @${f}: both fists on the grips (${s.gap.toFixed(3)} m apart)`);
  }
  const j7 = at("jab", 7).head[2], j8 = at("jab", 8).head[2];
  assert.ok(j8 >= 1.25, `jab @8: the head end ${j8.toFixed(2)} m ahead`);
  assert.ok(j8 > j7, `still going forward (${j7.toFixed(3)} → ${j8.toFixed(3)})`);
  // The lamp (through the animator and the acting layer, which put the staff in his fist): the
  // staff's wick at the lamp's wick when it is lit.
  const st = await stook(), P = st.fig.info.pole, lit = HERO_FRAMES.lightLamp.marks.lit, c = set.get("lightLamp");
  assert.ok(Math.abs(c.lamp - 1.95 * (rig.leg / 0.82)) < 1e-6, "the lamp's wick at 1.95 m (Stook's size)");
  play(st, "idle", 30);
  const wick = new THREE.Vector3();
  let state = -1;
  play(st, "lightLamp", lit, (i) => {
    if (i === lit - 1) {
      wick.set(...P.wick).applyMatrix4(st.fig.props.pole.matrixWorld);
      state = st.anim.acting.staff.state;
    }
  });
  assert.equal(state, 1, "in his hand");
  assert.ok(Math.abs(wick.y - c.lamp) < 0.05, `lightLamp @${lit}: the staff's wick at ${wick.y.toFixed(3)} m (lamp ${c.lamp})`);
});

/** Play `clip` (from its start) at 60 fps through the animator, the acting layer and the dress; `each(frame)` after each frame. */
function play(s, clip, n, each) {
  const { anim, fig } = s;
  anim.play(clip, { fade: 0, restart: true, once: !anim.info(clip).loop });
  for (let i = 0; i < n; i++) {
    anim.update(1 / 60);
    fig.root.updateMatrixWorld(true);
    fig.dress.update(1 / 60);
    each?.(i);
  }
}

test("moves: carried over idle, walk, sneak, jump, fall, land, hurt and hit, both fists stay on the grips and the staff clear of the skull", { skip }, async () => {
  const s = await stook(), { anim, fig } = s;
  const pole = fig.props.pole, P = fig.info.pole, h = fig.info.sockets.held.position;
  const inv = new THREE.Matrix4(), v = new THREE.Vector3(), foot = new THREE.Vector3(), tip = new THREE.Vector3(), skull = new THREE.Vector3(), hq = new THREE.Quaternion();
  const front = new THREE.Vector3(...P.gripFront), fails = [];
  play(s, "idle", 30);
  anim.carry("staff", 1, 1000);
  for (const clip of ["idle", "walk", "sneak", "jump", "fall", "land", "hurt", "hit"]) {
    const c = anim.info(clip), n = Math.round((c.loop ? Math.min(c.duration, 2) : c.duration) * 60);
    let off = 0, gap = Infinity, where = "";
    play(s, clip, n + 20, (i) => {
      if (i < 20) return; // the layer settled on the new clip
      inv.copy(pole.matrixWorld).invert();
      // The right fist holds the rear grip (the pole's origin), the left the front grip.
      off = Math.max(off, v.set(h[0], h[1], h[2]).applyMatrix4(fig.bones.RightHand.matrixWorld).applyMatrix4(inv).length());
      off = Math.max(off, v.set(-h[0], h[1], h[2]).applyMatrix4(fig.bones.LeftHand.matrixWorld).applyMatrix4(inv).distanceTo(front));
      // The skull: a 13 cm ball 10 cm up the head from its joint.
      fig.bones.Head.getWorldQuaternion(hq);
      fig.bones.Head.getWorldPosition(skull).add(v.set(0, 0.1, -0.02).applyQuaternion(hq));
      foot.set(...P.foot).applyMatrix4(pole.matrixWorld);
      tip.set(...P.tip).applyMatrix4(pole.matrixWorld);
      const ab = tip.clone().sub(foot), u = Math.min(1, Math.max(0, skull.clone().sub(foot).dot(ab) / ab.lengthSq()));
      const g = foot.clone().addScaledVector(ab, u).distanceTo(skull) - 0.13 - STAFF.radius;
      if (g < gap) [gap, where] = [g, `@${i - 20}`];
    });
    assert.equal(anim.acting.staff.state, 1, `${clip}: in his hands`);
    if (off > 0.02) fails.push(`${clip}: a fist ${(off * 100).toFixed(1)} cm off its grip`);
    if (gap < 0.03) fails.push(`${clip}: the staff ${(gap * 100).toFixed(1)} cm from the skull ${where}`);
  }
  anim.carry(null, 0, 1000);
  assert.deepEqual(fails, []);
});

// ---- on the post -----------------------------------------------------------------------------------

test("moves: posted, the nape sits on the hook's throat at the sim's rise, toes and heels hanging clear", { skip }, async () => {
  const { anim, rig, set } = await stook();
  const fit = anim.info("posted").fit, R = NUMBERS.hide.postRise;
  assert.ok(Math.abs(R - fit.rise) <= 0.005, `NUMBERS.hide.postRise ${R} = fit.rise ${fit.rise.toFixed(4)}`);
  assert.ok(Math.abs(fit.fwd - STAFF.plantBehind) < 0.005, `the post's axis ${fit.fwd.toFixed(3)} m behind his root (planted ${STAFF.plantBehind})`);
  // The nape measured from the standing posture the fit was made from (the clip's `standing`).
  const standing = set.get("posted").standing, pose = makePose(), fk = makeFK();
  assert.ok(standing && standing.q.length === BONES.length, "posted carries its standing posture");
  // The throat (root space, his root raised R): plumb above the planted foot, hookOut toward him.
  const throat = [0, STAFF.length - STAFF.hookBelowTip - STAFF.plantDepth - R, -fit.fwd + STAFF.hookOut];
  let nape = 0, toe = Infinity, heel = Infinity;
  const n = frames(set.get("posted"));
  for (let f = 0; f < n; f += 3) {
    set.sample("posted", f / 60, pose);
    nape = Math.max(nape, Math.hypot(...sub(postFit(rig, pose, standing).nape, throat)));
    poseFK(rig, pose, fk);
    for (const side of [0, 1]) {
      const foot = B[side ? "RightFoot" : "LeftFoot"], toeB = foot + 1;
      heel = Math.min(heel, fk.pos[foot][1] + vrot(fk.rot[foot], [0, -rig.ankleH, -rig.heelBack])[1] + R);
      toe = Math.min(toe, fk.pos[toeB][1] + vrot(fk.rot[toeB], [0, -rig.toeH, rig.toeLen])[1] + R);
    }
  }
  assert.ok(nape <= 0.01, `the nape within ${(nape * 100).toFixed(2)} cm of the throat`);
  assert.ok(toe >= 0.08, `toe tips ${toe.toFixed(3)} m up`);
  assert.ok(heel >= 0.15, `heels ${heel.toFixed(3)} m up`);
});

test("moves: knocked down, a slung staff stays 2 cm off the ground and a held one never goes under it", { skip }, async () => {
  const s = await stook(), { anim, fig } = s;
  const pole = fig.props.pole, P = fig.info.pole, foot = new THREE.Vector3(), tip = new THREE.Vector3();
  const lowest = () => Math.min(foot.set(...P.foot).applyMatrix4(pole.matrixWorld).y, tip.set(...P.tip).applyMatrix4(pole.matrixWorld).y);
  const n = frames(anim.info("knocked")) + 10;
  play(s, "idle", 40);
  let slung = Infinity;
  play(s, "knocked", n, () => {
    if (anim.acting.staff.state === 0) slung = Math.min(slung, lowest());
  });
  assert.equal(anim.acting.staff.state, 0, "slung through it");
  assert.ok(slung >= 0.02, `slung: ${slung.toFixed(3)} m`);
  play(s, "guard", 40);
  anim.carry("held", 1, 1000);
  let held = Infinity, inHand = 0;
  play(s, "knocked", n, () => {
    if (anim.acting.staff.state === 1) inHand++;
    held = Math.min(held, lowest());
  });
  anim.carry(null, 0, 1000);
  assert.ok(inHand > n * 0.9, `in his hand through it (${inHand} of ${n} frames)`);
  // Its ends ride on their radius (acting.js keeps both above the ground).
  assert.ok(held >= STAFF.radius - 0.002, `held: ${held.toFixed(3)} m`);
});
