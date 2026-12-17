// Arm smoothness (web/js/chars: clips.js solveArm, the gait swing and the hat hold's waypoint,
// animator.js fades): an arm swung up through shoulder height turns its fold smoothly instead of
// flipping it, the run's swing changes speed smoothly where it passes the middle, and a quick fade
// (a jump's, a landing's) still gives the arms ARM_FADE to get where they are going.
//
// On Stook's real model (stook.glb, parsed with three.js in node; skipped when it is not baked),
// driven by the troupe's Actor the way the stroll drives him (its controller is ported below) at
// 60 fps through 18 scripted moments (gait changes, stops, turns, jumps, a hit, the cheer):
//   - no arm bone turns more than 15° (8° about itself) in a frame in the chest's frame, outside
//     the clips' snaps (the jump's push, the hurt's jolt); the cheer at most 25°/25°;
//   - the right hand never passes in front of his face taking hold of the hat or letting go;
//   - the slung staff (staff.js STAFF.stow) stays clear of both arms and, in profile, the skull.
// The other characters' clips stay within 2° a frame of what they were before the arm fix.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { ARM_FADE, createAnimator } from "../../web/js/chars/animator.js";
import { castEntry, figureFromModel } from "../../web/js/chars/cast.js";
import { B, BONES, DEFAULT_REST, PARENT, makeClips, makeFK, makePose, makeRig, poseFK } from "../../web/js/chars/clips.js";
import { PROFILES } from "../../web/js/chars/profiles.js";
import { DEG, qangle } from "../../web/js/chars/quat.js";
import { STAFF, slingPitch } from "../../web/js/chars/staff.js";
import { Actor } from "../../web/js/ui/troupe.js";

const ARMS = ["Shoulder", "Arm", "ForeArm", "Hand"].flatMap((b) => ["Left" + b, "Right" + b]).map((n) => B[n]);
const rig = makeRig(DEFAULT_REST);

/** Per-frame (about 60 fps, a whole number of frames) turn of each arm bone through a clip: steps[k][bone] in degrees. */
function steps(set, name) {
  const clip = set.get(name), a = makePose(), b = makePose(), out = [], n = Math.round(clip.duration * 60);
  set.sample(name, 0, b);
  for (let k = 1; k <= n; k++) {
    const t = (clip.duration * k) / n;
    set.sample(name, t, a);
    out.push(ARMS.map((i) => qangle(a.q[i], b.q[i]) / DEG));
    for (const i of ARMS) b.q[i].splice(0, 4, ...a.q[i]);
  }
  return out;
}

test("arms: an arm raised through shoulder height never flips its fold (cheer, every profile)", () => {
  for (const [pk, P] of Object.entries(PROFILES)) {
    const set = makeClips(rig, P);
    const worst = Math.max(...steps(set, "cheer").flat());
    // The cheer throws the arms up at about 900°/s (15° a frame); the flip was 59–64° in a frame.
    assert.ok(worst < 45, `${pk}: cheer turns an arm bone ${worst.toFixed(0)}° in one frame`);
  }
});

test("arms: the hero's moves turn no arm bone more than 45° in a frame", () => {
  const set = makeClips(rig, PROFILES.hero);
  for (const name of ["idle", "walk", "run", "sneak", "jump", "fall", "land", "hurt", "cheer"]) {
    const worst = Math.max(...steps(set, name).flat());
    assert.ok(worst < 45, `${name}: ${worst.toFixed(0)}° in one frame`);
  }
});

/** Angular acceleration (°/frame²) of one bone through a loop at about 60 fps: |ω(k+1) − ω(k)|, ω the frame's turn as a rotation vector. */
function accel(set, name, bone) {
  const clip = set.get(name), p = makePose(), n = Math.round(clip.duration * 60), qs = [], w = [], out = [];
  for (let k = 0; k <= n + 1; k++) {
    set.sample(name, (clip.duration * (k % n)) / n, p);
    qs.push(p.q[bone].slice());
  }
  for (let k = 0; k + 1 < qs.length; k++) {
    const [ax, ay, az, aw] = qs[k], [bx, by, bz, bw] = qs[k + 1];
    // b · a⁻¹, on the near hemisphere
    let x = bw * -ax + bx * aw + by * -az - bz * -ay, y = bw * -ay - bx * -az + by * aw + bz * -ax;
    let z = bw * -az + bx * -ay - by * -ax + bz * aw, ww = bw * aw - bx * -ax - by * -ay - bz * -az;
    if (ww < 0) (x = -x), (y = -y), (z = -z), (ww = -ww);
    const s = Math.hypot(x, y, z), ang = s < 1e-12 ? 0 : (2 * Math.atan2(s, ww)) / DEG / s;
    w.push([x * ang, y * ang, z * ang]);
  }
  for (let k = 0; k + 1 < w.length; k++) out.push(Math.hypot(w[k + 1][0] - w[k][0], w[k + 1][1] - w[k][1], w[k + 1][2] - w[k][2]));
  return out;
}

test("arms: the run's swinging arm changes speed smoothly (no corner where it passes the middle)", () => {
  const set = makeClips(rig, PROFILES.hero);
  for (const bone of ["LeftArm", "LeftForeArm"]) {
    const acc = accel(set, "run", B[bone]), sorted = [...acc].sort((a, b) => a - b);
    const peak = sorted[sorted.length - 1], median = sorted[sorted.length >> 1];
    // A smooth swing peaks at about 3× its median acceleration; the old corner (forward swing ×1,
    // back swing ×back, switched where the swing passed the middle) peaked at 5–9×.
    assert.ok(peak < 3.5 * median, `run ${bone}: peak ${peak.toFixed(2)} vs median ${median.toFixed(2)} °/frame²`);
  }
});

// A figure with plain objects for bones (the animator only reads and writes these fields).
function fakeFigure() {
  const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
  const q4 = () => ({ x: 0, y: 0, z: 0, w: 1, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } });
  const bones = {}, rest = {};
  for (const name of BONES) {
    bones[name] = { name, quaternion: q4(), position: v3(...DEFAULT_REST[name]), parent: null };
    rest[name] = v3(...DEFAULT_REST[name]);
  }
  return { key: "fake", root: { position: v3(), quaternion: q4(), scale: v3(1, 1, 1) }, bones, rest, info: {} };
}

test("animator: a quick fade gives the legs their time and the arms at least ARM_FADE", () => {
  const anim = createAnimator(fakeFigure(), PROFILES.hero);
  const set = makeClips(anim.rig, PROFILES.hero), want = makePose();
  anim.play("idle", { fade: 0 });
  anim.update(1);
  anim.play("land", { fade: 0.05 });
  for (let t = 0; t < 0.06 - 1e-9; t += 1 / 60) anim.update(1 / 60);
  set.sample("land", anim.time, want);
  const leg = qangle(anim.output.q[B.LeftUpLeg], want.q[B.LeftUpLeg]) / DEG;
  const arm = Math.max(...ARMS.map((i) => qangle(anim.output.q[i], want.q[i]) / DEG));
  assert.ok(leg < 0.01, `the legs are there after their fade (${leg.toFixed(3)}°)`);
  assert.ok(arm > 1, `the arms are still on their way (${arm.toFixed(2)}°)`);
  for (let t = 0.06; t < ARM_FADE + 0.02; t += 1 / 60) anim.update(1 / 60);
  const now = makePose();
  set.sample("land", anim.time, now);
  const late = Math.max(...ARMS.map((i) => qangle(anim.output.q[i], now.q[i]) / DEG));
  assert.ok(late < 0.01, `the arms are there after ARM_FADE (${late.toFixed(3)}°)`);
});

test("animator: a stop and then a hit keeps the arms moving through the cuts", () => {
  const anim = createAnimator(fakeFigure(), PROFILES.hero);
  const turn = (a, b) => Math.max(...ARMS.map((i) => qangle(a[i], b[i]) / DEG));
  const snap = () => anim.output.q.map((q) => q.slice());
  anim.play("run", { fade: 0 });
  for (let k = 0; k < 60; k++) anim.update(1 / 60);
  // Run → walk → idle as the speed drops, then the hit one frame later (the third cut).
  anim.play("walk", { fade: 0.25 });
  for (let k = 0; k < 9; k++) anim.update(1 / 60);
  anim.play("idle", { fade: 0.3 });
  const a = snap();
  anim.update(1 / 60);
  const b = snap();
  anim.play("hurt", { fade: 0.2 });
  anim.update(1 / 60);
  const before = turn(a, b), after = turn(b, anim.output.q);
  assert.ok(before > 1, `the arms are on their way to the walk (${before.toFixed(2)}° a frame)`);
  assert.ok(after > 0.5 * before && after < 1.5 * before + 0.5, `${before.toFixed(2)}° a frame before the hit, ${after.toFixed(2)}° after`);
});

// ---- Other rigs and other characters, clip by clip --------------------------------------------------

/** Made up (as in animator.test.js): short legs, wide hips and shoulders, stubby arms. */
const STUBBY = mirror({
  Hips: [0, 0.5, 0], Spine: [0, 0.12, 0], Spine1: [0, 0.13, 0], Spine2: [0, 0.12, 0], Neck: [0, 0.08, 0], Head: [0, 0.09, 0],
  LeftShoulder: [0.09, 0.08, 0], LeftArm: [0.15, 0, 0], LeftForeArm: [0.2, 0, 0], LeftHand: [0.17, 0, 0],
  LeftUpLeg: [0.15, -0.05, 0], LeftLeg: [0, -0.2, 0], LeftFoot: [0, -0.19, 0], LeftToeBase: [0, -0.035, 0.1],
});
/** Made up: long thin limbs on a narrow frame (a very lanky scarecrow). */
const LANKY = mirror({
  Hips: [0, 1.17, 0], Spine: [0, 0.13, 0], Spine1: [0, 0.13, 0], Spine2: [0, 0.13, 0], Neck: [0, 0.16, 0], Head: [0, 0.1, 0],
  LeftShoulder: [0.035, 0.12, 0], LeftArm: [0.1, 0, 0], LeftForeArm: [0.4, 0, 0], LeftHand: [0.37, 0, 0],
  LeftUpLeg: [0.065, -0.04, 0], LeftLeg: [0, -0.53, 0], LeftFoot: [0, -0.53, 0], LeftToeBase: [0, -0.05, 0.16],
});
function mirror(left) {
  const out = { ...DEFAULT_REST, ...left };
  for (const [k, v] of Object.entries(left)) if (k.startsWith("Left")) out["Right" + k.slice(4)] = [-v[0], v[1], v[2]];
  return out;
}

test("arms: the hero's cheer and jump on a lanky and a stubby rig turn no arm bone 45° in a frame", () => {
  for (const [rk, rest] of Object.entries({ lanky: LANKY, stubby: STUBBY })) {
    const set = makeClips(makeRig(rest), PROFILES.hero);
    for (const name of ["cheer", "jump"]) {
      const worst = Math.max(...steps(set, name).flat());
      assert.ok(worst < 45, `${rk} ${name}: ${worst.toFixed(0)}° in one frame`);
    }
  }
});

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
const has = (key) => existsSync(join(DIR, `${key}.glb`));
const buffers = new Map();
/** A fresh parse of a cast member's model (each figure needs its own scene graph). */
async function model(key) {
  if (!buffers.has(key)) buffers.set(key, readFileSync(join(DIR, `${key}.glb`)));
  const buf = buffers.get(key);
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
  return { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} };
}

/** The worst per-frame turn (degrees) of the upper arms, forearms and hands through each clip, from the clip alone. */
function clipWorst(set, names) {
  const bones = ["Arm", "ForeArm", "Hand"].flatMap((b) => ["Left" + b, "Right" + b]).map((n) => B[n]);
  const out = {};
  for (const name of names) {
    const clip = set.get(name), a = makePose(), b = makePose();
    let worst = 0;
    set.sample(name, 0, b);
    for (let t = 1 / 60; t <= clip.duration; t += 1 / 60) {
      set.sample(name, t, a);
      for (const i of bones) worst = Math.max(worst, qangle(a.q[i], b.q[i]) / DEG);
      for (const i of bones) b.q[i].splice(0, 4, ...a.q[i]);
    }
    out[name] = worst;
  }
  return out;
}

// Before the arm fix (degrees a frame, rounded): each clip may get at most 2° worse.
const BEFORE = {
  pomp: { walk: 7, run: 1, sneak: 2, idle: 11, jump: 42, fall: 2, land: 10, hurt: 16, cheer: 21, signature: 51 },
  woolgather: { walk: 3, run: 7, sneak: 1, idle: 0, jump: 9, fall: 1, land: 7, hurt: 25, cheer: 18, signature: 21 },
  dummy: { walk: 4, run: 8, sneak: 2, idle: 0, jump: 16, fall: 3, land: 10, hurt: 11, cheer: 59, signature: 8 },
};

test("arms: Pomp, Woolgather and the dummy turn their arms no faster than before the arm fix (+2° a frame)", { skip: has("pomp") && has("woolgather") ? false : "the cast's models are not baked yet" }, async () => {
  for (const key of ["pomp", "woolgather", "dummy"]) {
    let set;
    if (key === "dummy") set = makeClips(rig, PROFILES.dummy);
    else {
      const anim = createAnimator(figureFromModel(key, await model(key)), PROFILES[castEntry(key).profile]);
      set = makeClips(anim.rig, anim.profile);
    }
    const worst = clipWorst(set, Object.keys(BEFORE[key]));
    for (const [name, was] of Object.entries(BEFORE[key])) {
      assert.ok(worst[name] <= was + 2, `${key} ${name}: ${worst[name].toFixed(1)}° a frame (was ${was}°)`);
    }
  }
});

// ---- Stook driven as the stroll drives him ----------------------------------------------------------

const FPS = 60, DT = 1 / FPS, STAND_YAW = 1.12, HERO_JUMP = 6.4;
/** The stroll's hero controller (ui/stroll.js), minus the keyboard. */
function makeHero(actor) {
  const h = { facing: 1, still: 0, dir: 0, running: false, jumpAt: -1, time: 0 };
  h.step = (dt) => {
    h.time += dt;
    if (h.jumpAt >= 0) {
      if (h.time - h.jumpAt > 0.2) h.jumpAt = -1;
      else if (actor.jump(HERO_JUMP)) h.jumpAt = -1;
    }
    let target = 0, brake = 8;
    if (h.dir && h.dir !== h.facing) {
      if (actor.mode === "air") {
        h.facing = h.dir;
        actor.speed *= 0.4;
      } else if (actor.speed < 0.4) h.facing = h.dir;
      else brake = 15;
    }
    if (h.dir === h.facing) target = h.running ? actor.gaitSpeed.run : actor.gaitSpeed.walk;
    if (actor.action && h.dir) actor.cancel();
    actor.x += actor.locomote(dt, target, h.running ? 5.5 : 4.5, brake) * h.facing;
    h.still = actor.speed < 0.05 && actor.mode === "ground" && !h.dir ? h.still + dt : 0;
    actor.turnTo(h.facing * (h.still > 0.6 ? STAND_YAW : Math.PI / 2), 16, dt, false);
    actor.update(dt);
  };
  return h;
}
const at = (t, when) => Math.abs(t - when) < DT / 2;
/** name → [seconds measured, script(h, t, actor), { pre: seconds settled first, setup }] */
const SCENARIOS = {
  idle: [8.5, (h, t, a) => { a.showClip = "idle"; }, { pre: 0.5 }],
  walk: [2.32, (h) => { h.dir = 1; }, { pre: 3 }],
  run: [2.1, (h) => { h.dir = 1; h.running = true; }, { pre: 3 }],
  sneak: [3.6, (h, t, a) => { a.showClip = "sneak"; }],
  "start-walk": [1.5, (h, t) => { h.dir = t > 0.2 ? 1 : 0; }],
  "walk-run": [1.6, (h, t) => { h.dir = 1; h.running = t > 0.2; }, { pre: 3 }],
  "start-run": [2.0, (h, t) => { h.dir = t > 0.2 ? 1 : 0; h.running = true; }],
  "run-stop": [1.6, (h, t) => { h.dir = t < 0.3 ? 1 : 0; h.running = true; }, { pre: 3 }],
  "walk-stop": [1.6, (h, t) => { h.dir = t < 0.3 ? 1 : 0; }, { pre: 3 }],
  "run-walk": [1.6, (h, t) => { h.dir = 1; h.running = t < 0.3; }, { pre: 3 }],
  "run-turn": [2.0, (h, t) => { h.dir = t < 0.3 ? 1 : -1; h.running = true; }, { pre: 3 }],
  "stand-jump": [2.0, (h, t) => { if (at(t, 0.2)) h.jumpAt = h.time; }],
  "run-jump": [2.0, (h, t) => { h.dir = 1; h.running = true; if (at(t, 0.3)) h.jumpAt = h.time; }, { pre: 3 }],
  "walk-jump": [2.0, (h, t) => { h.dir = 1; if (at(t, 0.3)) h.jumpAt = h.time; }, { pre: 3 }],
  fall: [1.6, () => {}, { pre: 0.3, setup: (a) => { a.anim.play("fall", { fade: 0 }); a.mode = "air"; } }],
  hurt: [1.6, (h, t, a) => { if (at(t, 0.2)) a.act("hurt"); }],
  "run-hurt": [2.0, (h, t, a) => { h.dir = t < 0.3 ? 1 : 0; h.running = true; if (t > 0.3 && !h.hurt && a.speed < 0.06) { h.hurt = 1; a.act("hurt"); } }, { pre: 3 }],
  cheer: [2.0, (h, t, a) => { if (at(t, 0.2)) a.act("cheer"); }],
};
// Scripts that start from a standstill wait for t = 0; the others hold their input while settling.
const FROM_STILL = new Set(["start-walk", "start-run", "stand-jump", "hurt", "cheer"]);

const runs = new Map();
/**
 * One scenario on a fresh Stook, every frame from t = 0: { frames: [{ t, clip, time, snap, pos, rot }], fig, rig }
 * with the pose's forward kinematics (positions and world rotations relative to his root).
 */
async function scenario(name) {
  if (runs.has(name)) return runs.get(name);
  const [len, script, o = {}] = SCENARIOS[name];
  const fig = figureFromModel("stook", await model("stook"));
  const actor = new Actor(castEntry("stook"), fig, 0);
  actor.control = "manual";
  const anim = actor.anim, rig = anim.rig, fk = makeFK(), frames = [];
  actor.place(0, 0, Math.PI / 2);
  o.setup?.(actor);
  const h = makeHero(actor);
  const pre = Math.round((o.pre ?? 1) * FPS), total = pre + Math.round(len * FPS);
  for (let i = 0; i < total; i++) {
    const t = (i - pre) * DT;
    if (t >= -1e-9) script(h, t, actor);
    else if (!FROM_STILL.has(name)) script(h, 0, actor);
    if (name === "fall") {
      actor.y = 50;
      actor.vy = 0;
    }
    h.step(DT);
    if (t < -1e-9) continue;
    poseFK(rig, anim.output, fk);
    const snaps = anim.info(anim.current)?.snaps || [];
    frames.push({
      t, clip: anim.current, time: anim.time,
      snap: snaps.some(([a, b]) => anim.time >= a - 1e-9 && anim.time <= b + 1e-9),
      pos: fk.pos.map((p) => p.slice()), rot: fk.rot.map((q) => q.slice()),
    });
  }
  const run = { frames, fig, rig };
  runs.set(name, run);
  return run;
}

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
const norm = (a) => { const l = Math.hypot(...a); return [a[0] / l, a[1] / l, a[2] / l]; };

const skipStook = has("stook") ? false : "stook.glb is not baked yet";
const MEASURED = ["Arm", "ForeArm", "Hand"].flatMap((b) => ["Left" + b, "Right" + b]);

test("arms/Stook: no arm bone turns more than 15° (8° about itself) a frame in his chest's frame, outside the snaps; the cheer 25°", { skip: skipStook }, async () => {
  const fails = [];
  for (const name of Object.keys(SCENARIOS)) {
    const { frames, rig: r } = await scenario(name);
    const [limTurn, limTwist] = name === "cheer" ? [25, 25] : [15, 8];
    // Each bone's own axis (toward its child joint; the hand's along the forearm).
    const axis = MEASURED.map((n) => norm(r.off[n.endsWith("Hand") ? B[n] : B[n] + 1]));
    let worst = { turn: 0, twist: 0, where: "" };
    let prev = null;
    for (const f of frames) {
      const chest = qinv(f.rot[B.Spine2]), cur = MEASURED.map((n) => qm(chest, f.rot[B[n]]));
      if (prev && !f.snap) {
        MEASURED.forEach((n, k) => {
          const turn = qangle(prev[k], cur[k]) / DEG, d = qm(qinv(prev[k]), cur[k]);
          let twist = Math.abs(2 * Math.atan2(dot(d, axis[k]), d[3])) / DEG;
          if (twist > 180) twist = 360 - twist;
          if (turn > worst.turn) worst = { ...worst, turn, where: `${n} ${f.clip}@${f.time.toFixed(3)}` };
          if (twist > worst.twist) worst = { ...worst, twist, whereTw: `${n} ${f.clip}@${f.time.toFixed(3)}` };
        });
      }
      prev = cur;
    }
    if (worst.turn > limTurn || worst.twist > limTwist) fails.push(`${name}: ${worst.turn.toFixed(1)}° (${worst.where}), twist ${worst.twist.toFixed(1)}° (${worst.whereTw})`);
  }
  assert.deepEqual(fails, []);
});

test("arms/Stook: the hat hand lets go round by his side, never in front of his face", { skip: skipStook }, async () => {
  for (const name of ["run-walk", "run-stop", "run-jump", "walk-run", "start-run"]) {
    const { frames, fig } = await scenario(name);
    const head = fig.head;
    let worst = -Infinity, where = "", seen = 0;
    for (const f of frames) {
      // A point 8 cm out along the forearm from the wrist (the knuckles), in the head's frame.
      const hand = f.pos[B.RightHand], d = norm(sub(hand, f.pos[B.RightForeArm]));
      const p = vrot(qinv(f.rot[B.Head]), sub(add(hand, d, 0.08), f.pos[B.Head]));
      if (p[1] < head.low[1] || p[1] > head.top[1]) continue; // only between the chin and the crown
      seen++;
      if (p[2] - head.front[2] > worst) {
        worst = p[2] - head.front[2];
        where = `${f.clip}@${f.time.toFixed(3)}`;
      }
    }
    assert.ok(seen > 10, `${name}: the hand is up by the head (${seen} frames)`);
    assert.ok(worst < 0, `${name}: the hand is ${(worst * 100).toFixed(1)} cm in front of the face at ${where}`);
  }
});

/** Closest distance between segments p1–q1 and p2–q2. */
function segDist(p1, q1, p2, q2) {
  const d1 = sub(q1, p1), d2 = sub(q2, p2), r = sub(p1, p2);
  const a = dot(d1, d1), e = dot(d2, d2), f = dot(d2, r), c = dot(d1, r), b = dot(d1, d2), den = a * e - b * b;
  let s = den > 1e-9 ? Math.min(1, Math.max(0, (b * f - c * e) / den)) : 0, t = (b * s + f) / e;
  if (t < 0) {
    t = 0;
    s = Math.min(1, Math.max(0, -c / a));
  } else if (t > 1) {
    t = 1;
    s = Math.min(1, Math.max(0, (b - c) / a));
  }
  return Math.hypot(...sub(add(p1, d1, s), add(p2, d2, t)));
}

test("arms/Stook: the slung staff stays 1.5 cm clear of his arms and 4 cm behind his skull in profile", { skip: skipStook }, async () => {
  // The staff as slung (STAFF.stow, his rest pose), carried by the chest; about its pivot the sling
  // counters (1 − pitchFollow) of the chest's pitch away from standing (18.2°).
  const S = STAFF.stow, REST_PITCH = 18.2 * DEG, len = Math.hypot(...sub(S.tip, S.foot));
  assert.ok(Math.abs(len - STAFF.length) < 0.01, `the stowed staff is ${len.toFixed(3)} m long`);
  const caps = [["LeftArm", "LeftForeArm", 0.06], ["LeftForeArm", "LeftHand", 0.05], ["LeftHand", null, 0.06], ["RightArm", "RightForeArm", 0.06], ["RightForeArm", "RightHand", 0.05], ["RightHand", null, 0.06]];
  const fails = [];
  for (const name of Object.keys(SCENARIOS)) {
    const { frames, rig: r } = await scenario(name);
    // Spine2 at rest: its joint is the sum of the rest offsets down from the hips (no turns at rest).
    let chestRest = [0, 0, 0];
    for (let i = B.Spine2; i >= 0; i = PARENT[i]) chestRest = add(chestRest, r.off[i]);
    const footL = sub(S.foot, chestRest), tipL = sub(S.tip, chestRest);
    let worstArm = { g: Infinity }, worstProfile = { g: Infinity };
    for (const f of frames) {
      const cq = f.rot[B.Spine2], cp = f.pos[B.Spine2];
      const F = add(cp, vrot(cq, footL)), T = add(cp, vrot(cq, tipL));
      let d = norm(sub(T, F));
      const P = add(F, d, S.pivot);
      const up = vrot(cq, [0, 1, 0]), pitch = Math.atan2(up[2], up[1]), a = slingPitch(pitch, REST_PITCH);
      d = [d[0], d[1] * Math.cos(a) - d[2] * Math.sin(a), d[1] * Math.sin(a) + d[2] * Math.cos(a)];
      const A = add(P, d, -S.pivot), Bt = add(P, d, len - S.pivot);
      for (const [b0, b1, rad] of caps) {
        const p = f.pos[B[b0]], q = b1 ? f.pos[B[b1]] : add(p, norm(sub(p, f.pos[PARENT[B[b0]]])), 0.12);
        const g = segDist(A, Bt, p, q) - rad - STAFF.radius;
        if (g < worstArm.g) worstArm = { g, where: `${b0} ${f.clip}@${f.time.toFixed(3)}` };
      }
      // In profile (the y–z plane): the skull, a 13 cm circle 10 cm above the head joint.
      const h = add(f.pos[B.Head], [0, 0.1, -0.02]);
      const dz = Bt[2] - A[2], dy = Bt[1] - A[1], s = Math.max(0, Math.min(1, ((h[2] - A[2]) * dz + (h[1] - A[1]) * dy) / (dz * dz + dy * dy)));
      const g = Math.hypot(A[2] + s * dz - h[2], A[1] + s * dy - h[1]) - 0.13 - STAFF.radius;
      if (g < worstProfile.g) worstProfile = { g, where: `${f.clip}@${f.time.toFixed(3)}` };
    }
    if (worstArm.g < 0.015) fails.push(`${name}: ${(worstArm.g * 100).toFixed(1)} cm from the ${worstArm.where}`);
    if (worstProfile.g < 0.04) fails.push(`${name}: ${(worstProfile.g * 100).toFixed(1)} cm behind the skull at ${worstProfile.where}`);
  }
  assert.deepEqual(fails, []);
});
