// The animation system (web/js/chars: quat.js, clips.js, profiles.js, animator.js) under node,
// without three.js: every clip on every profile gives clean poses, loops close, feet stand still
// on the floor at the advertised ground speed, knees only fold backward, arms stay out of wide
// bodies, blending stays normalised, the springs on extra bones stay bounded at any frame time,
// and update() allocates nothing. The same checks run on made-up extreme proportions.

import assert from "node:assert/strict";
import { test } from "node:test";
import { Session } from "node:inspector/promises";
import { createAnimator, springFor } from "../../web/js/chars/animator.js";
import { A, ACT, B, BONES, DEFAULT_REST, blendPose, makeClips, makeFK, makePose, makeRig, poseFK } from "../../web/js/chars/clips.js";
import { PROFILES, profileFor } from "../../web/js/chars/profiles.js";
import { DEG, qangle, qmul, qnorm, qrot, qrotInv, qslerp, qx, qy, qypr } from "../../web/js/chars/quat.js";

// ---- Characters to test on -----------------------------------------------------------------------

/** The test puppet's rest offsets (game/web/assets/characters/dummy.glb). */
const DUMMY = {
  ...DEFAULT_REST,
  Hips: [0, 0.809924, 0], Neck: [0, 0.12, 0], Head: [0, 0.07, 0],
  LeftUpLeg: [0.08, -0.04, 0], LeftLeg: [0, -0.36, 0], LeftFoot: [0, -0.34, 0],
  RightUpLeg: [-0.08, -0.04, 0], RightLeg: [0, -0.36, 0], RightFoot: [0, -0.34, 0],
};
/** Made up: short legs, wide hips and shoulders, stubby arms (a very round count). */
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
  const out = { ...left };
  for (const [k, v] of Object.entries(left)) if (k.startsWith("Left")) out["Right" + k.slice(4)] = [-v[0], v[1], v[2]];
  return out;
}
const RIGS = { dummy: DUMMY, stubby: STUBBY, lanky: LANKY };
const PROFILE_KEYS = ["dummy", "hero", "vampire", "werewolf"];
const GAITS = ["walk", "run", "sneak"];
/** Clips whose feet never leave the floor together (the lowest sole stays on it). */
const GROUNDED = ["idle", "walk", "sneak", "land", "hurt", "cheer", "signature"];
/** A profile whose signature is the moves' Strike a Light (Stook's: it hangs on the post). */
const strikeMoves = (profileKey) => !!PROFILES[profileKey].moves && PROFILES[profileKey].signature === "strike";
/** GROUNDED for a profile: Strike a Light leaves the floor. */
const grounded = (profileKey, clipName) => GROUNDED.includes(clipName) && !(clipName === "signature" && strikeMoves(profileKey));

const sets = new Map();
/** The clip set for a rig and a profile (cached: building one plans the gaits). */
function clipsFor(rigKey, profileKey) {
  const k = rigKey + "/" + profileKey;
  if (!sets.has(k)) {
    const rig = makeRig(RIGS[rigKey]);
    sets.set(k, { rig, clips: makeClips(rig, PROFILES[profileKey]) });
  }
  return sets.get(k);
}

/** Sample times over a clip: n + 1 evenly from 0 to its length. */
function times(clip, n) {
  const out = [];
  for (let i = 0; i <= n; i++) out.push((clip.duration * i) / n);
  return out;
}

// The sole's three contact points (heel, ball, toe tip) in the figure's space after poseFK.
const _v = [0, 0, 0];
function solePoints(rig, fk, side, out) {
  const foot = B[side ? "RightFoot" : "LeftFoot"], toe = foot + 1;
  const spec = [[foot, 0, -rig.ankleH, -rig.heelBack], [toe, 0, -rig.toeH, 0], [toe, 0, -rig.toeH, rig.toeLen]];
  for (let k = 0; k < 3; k++) {
    const [bone, x, y, z] = spec[k];
    qrot(_v, fk.rot[bone], [x, y, z]);
    out[k][0] = fk.pos[bone][0] + _v[0];
    out[k][1] = fk.pos[bone][1] + _v[1];
    out[k][2] = fk.pos[bone][2] + _v[2];
  }
  return out;
}
const lowest = (pts) => Math.min(pts[0][1], pts[1][1], pts[2][1]);
const points = () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]];

// ---- quat.js ---------------------------------------------------------------------------------------

test("quat: conventions the clips are written in", () => {
  const v = [0, 0, 0];
  // +X rotation tips +Z toward −Y (a nod; a knee folding the shin back).
  qrot(v, qx([0, 0, 0, 1], 90 * DEG), [0, 0, 1]);
  assert.ok(Math.abs(v[1] + 1) < 1e-9);
  // +Y rotation turns +Z toward +X (toward the character's left).
  qrot(v, qy([0, 0, 0, 1], 90 * DEG), [0, 0, 1]);
  assert.ok(Math.abs(v[0] - 1) < 1e-9);
  // qypr = Ry·Rx·Rz.
  const a = qypr([0, 0, 0, 1], 0.3, -0.4, 0.5);
  const b = qmul([0, 0, 0, 1], qy([0, 0, 0, 1], 0.3), qmul([0, 0, 0, 1], qx([0, 0, 0, 1], -0.4), [0, 0, Math.sin(0.25), Math.cos(0.25)]));
  assert.ok(qangle(a, b) < 1e-6);
  // Slerp stays unit and takes the short way round.
  const s = qslerp([0, 0, 0, 1], [0, 0, 0, 1], [0, 0, 0, -1], 0.5);
  assert.ok(Math.abs(Math.hypot(...s) - 1) < 1e-12 && qangle(s, [0, 0, 0, 1]) < 1e-6);
  // qrotInv undoes qrot.
  const q = qnorm([0, 0, 0, 1], [0.2, -0.5, 0.3, 0.8]);
  qrotInv(v, q, qrot(v, q, [0.3, -1, 2]));
  assert.ok(Math.hypot(v[0] - 0.3, v[1] + 1, v[2] - 2) < 1e-9);
});

// ---- Every clip, every profile, every body ----------------------------------------------------------

for (const rigKey of Object.keys(RIGS)) {
  for (const pk of PROFILE_KEYS) {
    const name = `${rigKey} body, ${pk} profile`;

    test(`${name}: every clip gives unit rotations and finite values`, () => {
      const { clips } = clipsFor(rigKey, pk);
      const pose = makePose();
      // The built-in clips are all there (a profile's moves or undead clips add more: kit.test.js).
      for (const c of ["cheer", "fall", "hurt", "idle", "jump", "land", "run", "signature", "sneak", "walk"]) assert.ok(clips.names.includes(c), c);
      for (const clipName of clips.names) {
        const clip = clips.get(clipName);
        assert.ok(clip.duration > 0.1 && Number.isFinite(clip.duration), `${clipName} has a length`);
        for (const t of times(clip, 240)) {
          clips.sample(clipName, t, pose);
          for (let i = 0; i < BONES.length; i++) {
            const q = pose.q[i];
            assert.ok(q.every(Number.isFinite), `${clipName} ${BONES[i]} finite at ${t}`);
            assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-6, `${clipName} ${BONES[i]} unit at ${t}`);
          }
          assert.ok(pose.hips.every(Number.isFinite), `${clipName} hips finite`);
          assert.ok(pose.jaw >= 0 && pose.jaw <= 1, `${clipName} jaw in 0..1`);
        }
      }
    });

    test(`${name}: loops are seamless`, () => {
      const { clips } = clipsFor(rigKey, pk);
      const a = makePose(), b = makePose();
      for (const clipName of clips.names) {
        const clip = clips.get(clipName);
        if (!clip.loop) continue;
        // Just before the end of the loop against its start: a seam would show as a jump.
        const h = clip.duration * 1e-6;
        clips.sample(clipName, clip.duration - h, a);
        clips.sample(clipName, 0, b);
        for (let i = 0; i < BONES.length; i++) assert.ok(qangle(a.q[i], b.q[i]) < 0.002, `${clipName} ${BONES[i]} continues round the loop`);
        assert.ok(Math.hypot(a.hips[0] - b.hips[0], a.hips[1] - b.hips[1], a.hips[2] - b.hips[2]) < 1e-4, `${clipName} hips continue round the loop`);
        // And no frame-to-frame pops anywhere inside it either.
        let prev = null;
        for (const t of times(clip, Math.ceil(clip.duration * 240))) {
          clips.sample(clipName, t, a);
          if (prev) for (let i = 0; i < BONES.length; i++) assert.ok(qangle(a.q[i], prev.q[i]) < 0.2, `${clipName} ${BONES[i]} smooth at ${t.toFixed(3)}`);
          prev = prev || makePose();
          for (let i = 0; i < BONES.length; i++) prev.q[i].splice(0, 4, ...a.q[i]);
        }
      }
    });

    test(`${name}: soles on the floor, knees fold only backward`, () => {
      const { rig, clips } = clipsFor(rigKey, pk);
      const pose = makePose(), fk = makeFK(), left = points(), right = points(), fwd = [0, 0, 0], pelvisFwd = [0, 0, 0];
      // The hinge-direction bound is the built-in clips' (gaits, idle, air, hurt, cheer). Stook's
      // moves (moves.js) turn the hips over a planted foot in the lunges and the sweep, and lie,
      // roll and collapse: moves.test checks those clips; here they keep the hinge and sole checks.
      const builtIn = PROFILES[pk].moves ? new Set(makeClips(rig, { ...PROFILES[pk], moves: undefined }).names) : null;
      for (const clipName of clips.names) {
        const clip = clips.get(clipName);
        const fromMoves = !!builtIn && (!builtIn.has(clipName) || (clipName === "signature" && strikeMoves(pk)));
        let lowMin = Infinity, lowMax = -Infinity;
        for (const t of times(clip, 240)) {
          clips.sample(clipName, t, pose);
          poseFK(rig, pose, fk);
          const low = Math.min(lowest(solePoints(rig, fk, 0, left)), lowest(solePoints(rig, fk, 1, right)));
          lowMin = Math.min(lowMin, low);
          lowMax = Math.max(lowMax, low);
          for (const leg of ["LeftLeg", "RightLeg"]) {
            const q = pose.q[B[leg]];
            // The knee is a pure hinge about +X with a positive angle: the shin folds back.
            assert.ok(Math.abs(q[1]) < 1e-9 && Math.abs(q[2]) < 1e-9, `${clipName} ${leg} is a hinge`);
            assert.ok(q[0] >= 0 && q[3] > 0, `${clipName} ${leg} bends backward`);
            // ...about a hinge that runs across the pelvis (+X: the left of the body), so the knee
            // points roughly the way the pelvis faces, never out to the side or backward.
            qrot(fwd, fk.rot[B[leg] - 1], [1, 0, 0]);
            qrotInv(pelvisFwd, fk.rot[B.Hips], fwd);
            const off = Math.acos(Math.min(1, pelvisFwd[0])) / DEG;
            if (!fromMoves) assert.ok(off < 50, `${clipName} ${leg}: knee hinge ${off.toFixed(0)}° off the pelvis's side axis at ${t.toFixed(2)}`);
          }
        }
        assert.ok(lowMin > -0.004, `${clipName}: no sole sinks into the floor (${(lowMin * 100).toFixed(2)} cm)`);
        if (grounded(pk, clipName)) assert.ok(lowMax < 0.01, `${clipName}: a sole stays on the floor (${(lowMax * 100).toFixed(2)} cm)`);
      }
    });

    test(`${name}: hanging arms stay outside the body`, () => {
      const { rig, clips } = clipsFor(rigKey, pk);
      const P = PROFILES[pk], sh = rig.shoulderHalf;
      const pose = makePose(), fk = makeFK(), p = [0, 0, 0], hips = [0, 0, 0];
      let worst = Infinity;
      for (const clipName of ["idle", "walk", "sneak", "land"]) {
        for (const t of times(clips.get(clipName), 120)) {
          clips.sample(clipName, t, pose);
          poseFK(rig, pose, fk);
          const chest = fk.rot[B.Spine2], c0 = fk.pos[B.Spine2];
          qrotInv(hips, chest, [fk.pos[B.Hips][0] - c0[0], fk.pos[B.Hips][1] - c0[1], fk.pos[B.Hips][2] - c0[2]]);
          for (const joint of ["LeftHand", "RightHand", "LeftForeArm", "RightForeArm"]) {
            const j = fk.pos[B[joint]];
            qrotInv(p, chest, [j[0] - c0[0], j[1] - c0[1], j[2] - c0[2]]);
            // Only where the trunk is at its widest: from half way between chest and hips down to the hips.
            const along = p[1] / hips[1];
            if (along < 0.55 || along > 1) continue;
            const cx = hips[0] * along, cz = hips[2] * along + P.body.forward * sh;
            const rho = Math.hypot((p[0] - cx) / (P.body.width * sh), (p[2] - cz) / (P.body.depth * sh));
            worst = Math.min(worst, rho);
          }
        }
      }
      assert.ok(worst > 0.97, `elbows and wrists clear the trunk (closest ${worst.toFixed(2)} of its radius)`);
    });

    test(`${name}: blending two clips stays normalised`, () => {
      const { clips } = clipsFor(rigKey, pk);
      const a = makePose(), b = makePose(), out = makePose();
      for (const [x, y] of [["idle", "walk"], ["walk", "run"], ["run", "jump"], ["fall", "land"], ["hurt", "signature"], ["sneak", "cheer"]]) {
        for (const t of [0, 0.13, 0.4, 0.77]) {
          clips.sample(x, t * clips.get(x).duration, a);
          clips.sample(y, t * clips.get(y).duration, b);
          for (const w of [0, 0.25, 0.5, 0.9, 1]) {
            blendPose(out, a, b, w);
            for (let i = 0; i < BONES.length; i++) assert.ok(Math.abs(Math.hypot(...out.q[i]) - 1) < 1e-9, `${x}→${y} ${BONES[i]}`);
            assert.ok(Math.abs(out.hips[1] - (a.hips[1] + (b.hips[1] - a.hips[1]) * w)) < 1e-12);
          }
          // The ends are the clips themselves.
          blendPose(out, a, b, 0);
          for (let i = 0; i < BONES.length; i++) assert.ok(qangle(out.q[i], a.q[i]) < 1e-6);
          blendPose(out, a, b, 1);
          for (let i = 0; i < BONES.length; i++) assert.ok(qangle(out.q[i], b.q[i]) < 1e-6);
        }
      }
    });
  }
}

// ---- The animator on a stand-in figure --------------------------------------------------------------

/** A plain object shaped like makeFigure()'s result: bones with quaternion/position setters. */
function fakeFigure(rest = DUMMY, extras = {}) {
  const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
  const q4 = () => ({ x: 0, y: 0, z: 0, w: 1, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } });
  const bones = {}, restOut = {};
  const parents = {
    Spine: "Hips", Spine1: "Spine", Spine2: "Spine1", Neck: "Spine2", Head: "Neck",
    LeftShoulder: "Spine2", LeftArm: "LeftShoulder", LeftForeArm: "LeftArm", LeftHand: "LeftForeArm",
    RightShoulder: "Spine2", RightArm: "RightShoulder", RightForeArm: "RightArm", RightHand: "RightForeArm",
    LeftUpLeg: "Hips", LeftLeg: "LeftUpLeg", LeftFoot: "LeftLeg", LeftToeBase: "LeftFoot",
    RightUpLeg: "Hips", RightLeg: "RightUpLeg", RightFoot: "RightLeg", RightToeBase: "RightFoot",
  };
  const add = (name, parent, off) => {
    bones[name] = { name, quaternion: q4(), position: v3(...off), parent: parent ? bones[parent] : null };
    restOut[name] = v3(...off);
  };
  for (const name of BONES) add(name, parents[name], rest[name]);
  for (const [name, { parent, off }] of Object.entries(extras)) add(name, parent, off);
  return {
    key: "fake",
    root: { position: v3(), quaternion: q4(), scale: v3(1, 1, 1) },
    bones, rest: restOut,
    info: { bones: [...BONES, ...Object.keys(extras)], height: 1.6 },
  };
}
const EXTRAS = {
  Tail: { parent: "Hips", off: [0, 0.02, -0.11] },
  Cape1: { parent: "Spine2", off: [0, 0.08, -0.1] },
  Cape2: { parent: "Cape1", off: [0, -0.35, -0.02] },
  Cape3: { parent: "Cape2", off: [0, -0.3, 0] },
  HatTip: { parent: "Head", off: [0, 0.2, 0] },
  EarL: { parent: "Head", off: [0.06, 0.08, 0] },
  Jaw: { parent: "Head", off: [0, -0.02, 0.03] },
  Beard: { parent: "Jaw", off: [0, -0.05, 0.06] },
  Lantern: { parent: "LeftHand", off: [0.1, -0.05, 0] },
};

test("animator: the contract (clips, play, update, speedOf, current)", () => {
  const figure = fakeFigure();
  const anim = createAnimator(figure, PROFILES.hero);
  for (const c of ["idle", "walk", "run", "jump", "fall", "land", "hurt", "cheer", "signature", "sneak"]) assert.ok(anim.clips.includes(c), c);
  assert.equal(anim.current, "idle");
  anim.update(1 / 60);
  assert.ok(figure.bones.Hips.position.y > 0.5, "the hips are placed");
  for (const g of GAITS) assert.ok(anim.speedOf(g) > 0.2 && anim.speedOf(g) < 6, `${g} has a ground speed (${anim.speedOf(g).toFixed(2)})`);
  assert.ok(anim.speedOf("run") > anim.speedOf("walk") && anim.speedOf("walk") > anim.speedOf("sneak"));
  for (const c of ["idle", "jump", "fall", "land", "hurt", "cheer", "signature"]) assert.equal(anim.speedOf(c), 0);
  assert.equal(anim.speedOf("nope"), 0);
  assert.throws(() => anim.play("nope"));
  assert.equal(anim.play("walk"), anim, "play chains");
  assert.equal(anim.current, "walk");
  // A one-shot holds its last frame and reports once; resume goes back to the loop before it.
  let done = 0;
  anim.play("hurt", { onDone: () => done++ });
  for (let i = 0; i < 120; i++) anim.update(1 / 60);
  assert.equal(done, 1);
  assert.equal(anim.current, "hurt");
  assert.ok(anim.done);
  anim.play("walk", { fade: 0 });
  anim.play("cheer", { resume: true, speed: 2 });
  for (let i = 0; i < 120; i++) anim.update(1 / 60);
  assert.equal(anim.current, "walk", "returned to the walk");
  // A jump: the fall loops in the air, the landing goes back to the walk (not to the fall).
  anim.play("walk", { fade: 0 });
  anim.update(0.3);
  anim.play("jump", { onDone: (a) => a.play("fall") });
  for (let i = 0; i < 60; i++) anim.update(1 / 60);
  assert.equal(anim.current, "fall");
  anim.play("land", { resume: true });
  for (let i = 0; i < 90; i++) anim.update(1 / 60);
  assert.equal(anim.current, "walk", "landed back into the walk");
  // Setting off from a standstill starts at the passing pose; restart starts at 0.
  anim.play("idle", { fade: 0 });
  anim.play("walk");
  assert.ok(Math.abs(anim.time - anim.info("walk").start) < 1e-9 && anim.info("walk").start > 0);
  anim.play("run");
  assert.ok(Math.abs(anim.phase - anim.info("walk").start / anim.info("walk").duration) < 1e-9, "gait to gait keeps the phase");
  anim.play("run", { restart: true });
  assert.equal(anim.time, 0);
  // Speed scales time.
  anim.play("run", { fade: 0, speed: 0.5 });
  const t0 = anim.time;
  anim.update(0.1);
  assert.ok(Math.abs(anim.time - t0 - 0.05) < 1e-9);
  anim.speed = 2;
  anim.update(0.1);
  assert.ok(Math.abs(anim.time - t0 - 0.25) < 1e-9);
  // Marks fire as they pass.
  const marks = [];
  anim.onMark = (m, c) => marks.push(c + ":" + m);
  anim.play("jump", { fade: 0.1 });
  for (let i = 0; i < 60; i++) anim.update(1 / 60);
  assert.ok(marks.includes("jump:takeoff"));
  assert.equal(profileFor("stook"), PROFILES.hero);
  assert.equal(profileFor("pomp"), PROFILES.vampire);
  assert.equal(profileFor("woolgather"), PROFILES.werewolf);
  assert.equal(profileFor("hero"), PROFILES.hero);
  for (const old of ["rattlecrow", "count", "bramble"]) assert.equal(profileFor(old), PROFILES.dummy, `the old key ${old} is gone`);
  assert.equal(profileFor("someone"), PROFILES.dummy);
});

test("animator: cross-fades slerp from the old clip to the new one", () => {
  const figure = fakeFigure();
  const anim = createAnimator(figure, PROFILES.dummy);
  const last = BONES.map(() => [0, 0, 0, 1]);
  const keep = () => anim.output.q.forEach((q, i) => last[i].splice(0, 4, ...q));
  const change = () => Math.max(...anim.output.q.map((q, i) => qangle(q, last[i])));
  anim.play("idle", { fade: 0 });
  anim.update(0.5);
  keep();
  // A sixtieth of a second into a half-second fade from the idle the pose has hardly moved.
  anim.play("run", { fade: 0.5 });
  anim.update(1 / 60);
  assert.ok(change() < 0.02, `a fade starts gently (${change().toFixed(3)} rad)`);
  for (let i = 0; i < 9; i++) anim.update(1 / 60);
  keep();
  anim.update(1 / 60);
  const before = change();
  keep();
  // Cut into the fade with another clip: the fade under way carries on underneath the new one,
  // so the pose neither jumps nor stops dead (it moves on about as it was moving).
  anim.play("jump", { fade: 0.3 });
  anim.update(1 / 60);
  const after = change();
  assert.ok(after < 1.3 * before + 0.01 && after > 0.5 * before, `a fade cut short carries on as it was going (${before.toFixed(3)} → ${after.toFixed(3)} rad)`);
  for (let i = 0; i < 300; i++) anim.update(1 / 60);
  for (const q of anim.output.q) assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-9);
  // Half way through a fade the output is exactly the slerp of the two clips at their own times.
  const clips = makeClips(anim.rig, PROFILES.dummy), a = makePose(), b = makePose(), want = makePose();
  anim.play("idle", { fade: 0, restart: true });
  anim.update(1.25);
  anim.play("cheer", { fade: 1 });
  anim.update(0.5);
  clips.sample("idle", 1.75, a);
  clips.sample("cheer", 0.5, b);
  blendPose(want, a, b, 0.5); // smoothstep(0.5) = 0.5
  for (let i = 0; i < BONES.length; i++) assert.ok(qangle(want.q[i], anim.output.q[i]) < 1e-6, BONES[i]);
  assert.ok(Math.abs(want.hips[1] - anim.output.hips[1]) < 1e-9);
});

for (const pk of PROFILE_KEYS) {
  test(`animator, ${pk}: the planted foot stands still at speedOf() (walk, run, sneak)`, () => {
    for (const rigKey of Object.keys(RIGS)) {
      const figure = fakeFigure(RIGS[rigKey]);
      const anim = createAnimator(figure, PROFILES[pk]);
      const fk = makeFK(), pts = [points(), points()], prev = [points(), points()];
      for (const gait of GAITS) {
        // A glide (Pomp's run: the suit carries him) never touches the floor; see the glide test.
        if (anim.info(gait).glide) continue;
        for (const playSpeed of [1, 0.6]) {
          anim.play(gait, { fade: 0, speed: playSpeed, restart: true });
          const v = anim.speedOf(gait) * playSpeed, dt = 1 / 240, n = Math.ceil(anim.info(gait).duration / playSpeed / dt);
          let z = 0, worst = 0, sum = 0, count = 0;
          for (let i = 0; i <= n; i++) {
            z += v * dt;
            figure.root.position.z = z;
            anim.update(dt);
            poseFK(anim.rig, anim.output, fk);
            for (let s = 0; s < 2; s++) {
              solePoints(anim.rig, fk, s, pts[s]);
              for (let k = 0; k < 3; k++) {
                const a = prev[s][k], b = pts[s][k];
                // A point on the floor in two samples running is planted: its world speed must be ~0.
                if (i > 0 && a[1] < 0.001 && b[1] < 0.001) {
                  const speed = Math.hypot(b[0] - a[0], b[2] + z - (a[2] + z - v * dt)) / dt;
                  worst = Math.max(worst, speed);
                  sum += speed;
                  count++;
                }
                a[0] = b[0]; a[1] = b[1]; a[2] = b[2];
              }
            }
          }
          assert.ok(count > n * 0.4, `${rigKey} ${gait}: feet spend time on the floor`);
          assert.ok(worst < 0.1, `${rigKey} ${gait} ×${playSpeed}: planted foot slides at most ${worst.toFixed(3)} m/s`);
          assert.ok(sum / count < 0.005, `${rigKey} ${gait} ×${playSpeed}: mean slip ${(sum / count).toFixed(4)} m/s`);
        }
      }
    }
  });
}

test("animator: Pomp's run is a glide: bolt upright, the clogs dangling toes-down off the floor", () => {
  for (const rigKey of Object.keys(RIGS)) {
    const { rig, clips } = clipsFor(rigKey, "vampire");
    const clip = clips.get("run");
    assert.ok(clip.glide && clip.gait && clip.loop, "the run is a glide gait");
    assert.ok(clip.speed > 1.5, `it glides at the party's running pace (${clip.speed} m/s)`);
    const pose = makePose(), fk = makeFK(), up = [0, 0, 0];
    for (const t of times(clip, 48)) {
      clips.sample("run", t, pose);
      poseFK(rig, pose, fk);
      for (let s = 0; s < 2; s++) {
        const low = Math.min(...solePoints(rig, fk, s, points()).map((p) => p[1]));
        assert.ok(low > 0.1 * rig.leg, `${rigKey}: sole ${low.toFixed(3)} m off the floor at ${t.toFixed(2)}`);
        const toe = fk.pos[s ? B.RightToeBase : B.LeftToeBase], ankle = fk.pos[s ? B.RightFoot : B.LeftFoot];
        assert.ok(toe[1] < ankle[1], `${rigKey}: toes hang below the ankle`);
      }
      qrot(up, fk.rot[B.Spine2], [0, 1, 0]);
      assert.ok(up[1] > Math.cos(14 * DEG), `${rigKey}: the chest stays upright (${(Math.acos(up[1]) / DEG).toFixed(1)}°)`);
      assert.equal(pose.act[A.air], 1, "the cape is flared (act.air)");
    }
  }
});

test("animator: the gaits step in time and keep the walk's character per profile", () => {
  // Distinct personalities: the count takes quick short steps, the werewolf slow ones, the
  // scarecrow long ones (all relative to their own legs).
  const walk = (pk) => clipsFor("dummy", pk).clips.get("walk");
  assert.ok(walk("vampire").duration < walk("dummy").duration && walk("werewolf").duration > walk("dummy").duration);
  assert.ok(walk("hero").stride > walk("dummy").stride && walk("vampire").stride < walk("hero").stride);
  for (const pk of PROFILE_KEYS) {
    const { rig, clips } = clipsFor("dummy", pk);
    const pose = makePose();
    // Contact, down, passing, up: the hips are lowest soon after each contact, highest as the legs pass.
    const c = clips.get("walk"), ys = times(c, 200).map((t) => clips.sample("walk", t, pose).hips[1]);
    const low = ys.indexOf(Math.min(...ys)) / 200, high = ys.indexOf(Math.max(...ys)) / 200;
    const nearest = (p, targets) => Math.min(...targets.map((x) => Math.abs(p - x)));
    assert.ok(nearest(low, [0.03, 0.53]) < 0.12, `${pk}: hips lowest just after contact (${low})`);
    assert.ok(nearest(high, [0.3, 0.8]) < 0.15, `${pk}: hips highest at passing (${high})`);
    assert.ok(Math.max(...ys) - Math.min(...ys) > 0.004 * rig.leg, `${pk}: the hips bob`);
  }
});

test("animator: springs on extra bones stay bounded at dt = 0.001, 1/60 and 0.5", () => {
  for (const pk of PROFILE_KEYS) {
    for (const dt of [0.001, 1 / 60, 0.5]) {
      const figure = fakeFigure(DUMMY, EXTRAS);
      const anim = createAnimator(figure, PROFILES[pk]);
      const springs = anim.extras.filter((e) => e.spring);
      assert.equal(springs.length, 8, "every extra but the jaw gets a spring (also one hanging off the jaw)");
      assert.equal(anim.extras.find((e) => e.name === "Jaw").rule.jaw > 0, true, "the jaw follows the clips");
      const steps = Math.ceil(6 / dt);
      let z = 0, maxJaw = 0;
      for (let i = 0; i < steps; i++) {
        const t = i * dt;
        // Walk, run, stop dead, jump, get hurt, teleport, spin round: everything a game does.
        if (i === 0) anim.play("walk");
        if (t >= 1.5 && t - dt < 1.5) anim.play("run");
        if (t >= 3 && t - dt < 3) anim.play("hurt");
        if (t >= 3.8 && t - dt < 3.8) anim.play("jump", { onDone: (a) => a.play("fall") });
        if (t >= 4.6 && t - dt < 4.6) anim.play("signature");
        const v = t < 1.5 ? anim.speedOf("walk") : t < 3 ? anim.speedOf("run") : 0;
        z += v * dt;
        if (t >= 2.5 && t - dt < 2.5) z += 30; // teleport
        figure.root.position.z = z;
        const yaw = t > 4 ? Math.sin(t * 9) * 1.5 : 0;
        figure.root.quaternion.set(0, Math.sin(yaw / 2), 0, Math.cos(yaw / 2));
        anim.update(dt);
        maxJaw = Math.max(maxJaw, figure.bones.Jaw.quaternion.x);
        for (const e of springs) {
          const q = e.bone.quaternion;
          const len = Math.hypot(q.x, q.y, q.z, q.w);
          assert.ok(Number.isFinite(len) && Math.abs(len - 1) < 1e-6, `${pk} dt ${dt} ${e.name} rotation is unit`);
          const angle = (2 * Math.acos(Math.min(1, Math.abs(q.w)))) / DEG;
          assert.ok(angle <= e.rule.limit + 0.5, `${pk} dt ${dt} ${e.name} stays within ${e.rule.limit}° (${angle.toFixed(1)})`);
          for (const k of [0, 1, 2]) assert.ok(Math.abs(e.spring.v[k]) < 100, `${pk} dt ${dt} ${e.name} speed bounded`);
        }
      }
      if (dt < 0.1) assert.ok(maxJaw > 0.05, `${pk}: the jaw opened (hurt or signature)`);
    }
  }
});

test("animator: springs trail the motion and settle when it stops", () => {
  const figure = fakeFigure(DUMMY, EXTRAS);
  const anim = createAnimator(figure, PROFILES.vampire);
  const cape = anim.extras.find((e) => e.name === "Cape2");
  assert.match(cape.rule.match, /cape/);
  assert.equal(springFor(PROFILES.vampire, "Cape2"), cape.rule);
  assert.equal(springFor(PROFILES.vampire, "SomethingElse"), PROFILES.vampire.spring);
  // The tip against where the body's pose puts it (its target): standing, only gravity's sag.
  const lag = () => cape.spring.p[2] - cape.spring.target[2];
  anim.play("idle", { fade: 0 });
  for (let i = 0; i < 180; i++) anim.update(1 / 60);
  const restLag = lag();
  // Running forward (+Z), it streams out behind (−Z).
  anim.play("run", { fade: 0.1 });
  let z = 0, runLag = 0;
  for (let i = 0; i < 120; i++) {
    z += anim.speedOf("run") / 60;
    figure.root.position.z = z;
    anim.update(1 / 60);
    if (i >= 60) runLag += lag() / 60;
  }
  assert.ok(runLag < restLag - 0.02, `the cape streams behind (${(restLag - runLag).toFixed(3)} m)`);
  // Stopping dead, it swings on and settles back.
  anim.play("idle", { fade: 0.2 });
  const swings = [];
  for (let i = 0; i < 300; i++) {
    anim.update(1 / 60);
    swings.push(lag());
  }
  assert.ok(Math.max(...swings.slice(0, 60)) > restLag + 0.005, "it swings past rest when the body stops");
  const last = swings.slice(-60);
  assert.ok(Math.max(...last) - Math.min(...last) < 0.01, "and settles");
  assert.ok(Math.abs(swings.at(-1) - restLag) < 0.02, "back where it hung");
});

test("animator: a pause (huge dt), a zero dt and a reset are harmless", () => {
  const figure = fakeFigure(DUMMY, EXTRAS);
  const anim = createAnimator(figure, PROFILES.werewolf);
  anim.play("walk");
  for (let i = 0; i < 30; i++) anim.update(1 / 60);
  anim.update(0);
  anim.update(-1);
  anim.update(30); // the app was in the background
  anim.update(NaN);
  for (const e of anim.extras) {
    const q = e.bone.quaternion;
    assert.ok([q.x, q.y, q.z, q.w].every(Number.isFinite), e.name);
  }
  anim.reset();
  anim.update(1 / 60);
  for (const q of anim.output.q) assert.ok(Math.abs(Math.hypot(...q) - 1) < 1e-9);
});

test("animator: update() allocates no arrays or objects", async () => {
  // V8's sampling heap profiler reports every sampled allocation with its size and call stack.
  // At a 16-byte interval nearly every array, object or closure (40 bytes and up) is caught;
  // what remains below that is the engine boxing numbers passed between functions, which
  // costs nothing to collect. One allocation a frame in the animator would show ~once a frame.
  const figure = fakeFigure(DUMMY, EXTRAS);
  const anim = createAnimator(figure, PROFILES.hero);
  const outputQ = anim.output.q, hipsQ = figure.bones.Hips.quaternion;
  const opts = { walk: { fade: 0.2 }, run: { fade: 0.2 }, jump: { fade: 0.1, onDone: () => {} }, hurt: { fade: 0.1 } };
  const cycle = (frames, extra) => {
    for (let i = 0; i < frames; i++) {
      const k = i % 300;
      if (k === 0) anim.play("walk", opts.walk);
      if (k === 60) anim.play("run", opts.run);
      if (k === 70) anim.play("hurt", opts.hurt); // cut into the fade
      if (k === 150) anim.play("jump", opts.jump);
      figure.root.position.z += 0.02;
      anim.update(1 / 60);
      if (extra) extra(i);
    }
  };
  anim.onMark = () => {};
  cycle(6000); // warm up every path so the code is compiled
  const session = new Session();
  session.connect();
  const objects = async (frames, extra) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extra);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    // Which profile nodes run inside our files (directly or in a builtin they call)?
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/chars/") ? "animator" : url.includes("animator.test") ? "test" : inside;
      where.set(node.id, own);
      for (const child of node.children) walk(child, own);
    })(profile.head, null);
    const count = { animator: 0, test: 0, numbers: 0 };
    for (const s of profile.samples) {
      const own = where.get(s.nodeId);
      if (!own) continue;
      if (s.size >= 40) count[own]++;
      else if (own === "animator") count.numbers += s.size;
    }
    return count;
  };
  const frames = 900;
  const clean = await objects(frames);
  // The control: one small array a frame from this file is seen nearly every frame.
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  // A few stray samples remain (the optimiser folds several number boxes into one bigger
  // allocation now and then); one real allocation a frame would be ~frames.
  assert.ok(clean.animator < frames / 4, `${clean.animator} objects over ${frames} frames`);
  assert.equal(anim.output.q, outputQ, "the output pose is reused");
  assert.equal(figure.bones.Hips.quaternion, hipsQ, "bones are written in place");
});

// ---- Hands that reach for something (the arm IK: armSpec at / atW / atHead) ----------------------

/** A joint's position in another joint's frame after poseFK. */
function inFrameOf(fk, joint, frame) {
  const p = fk.pos[joint], o = fk.pos[frame], v = [0, 0, 0];
  return qrotInv(v, fk.rot[frame], [p[0] - o[0], p[1] - o[1], p[2] - o[2]]);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

for (const rigKey of Object.keys(RIGS)) {
  test(`${rigKey}: the three cheers do what they say`, () => {
    const pose = makePose(), fk = makeFK();
    // Pomp claps: the hands meet in front of the chest.
    {
      const { rig, clips } = clipsFor(rigKey, "vampire");
      const clip = clips.get("cheer");
      let closest = Infinity, front = 0;
      for (const t of times(clip, 240)) {
        clips.sample("cheer", t, pose);
        poseFK(rig, pose, fk);
        const d = dist(fk.pos[B.LeftHand], fk.pos[B.RightHand]);
        if (d < closest) {
          closest = d;
          front = inFrameOf(fk, B.LeftHand, B.Spine2)[2];
        }
      }
      // (Short arms on a round body stop a little short: the hands may not go into the belly.)
      const span = dist(fk.pos[B.LeftArm], fk.pos[B.RightArm]);
      assert.ok(closest < 0.45 * span, `clap: the wrists come within ${closest.toFixed(3)} m (shoulders ${span.toFixed(3)} m apart)`);
      assert.ok(front > 0.12, `clap: the hands meet ${front.toFixed(3)} m in front of the chest`);
    }
    // Woolgather shakes his fists up beside his head: clear of the face (out past the shoulders),
    // not behind him, above the chest and never overhead.
    {
      const { rig, clips } = clipsFor(rigKey, "werewolf");
      const clip = clips.get("cheer");
      for (const t of times(clip, 60).slice(12, -12)) {
        clips.sample("cheer", t, pose);
        poseFK(rig, pose, fk);
        const half = dist(fk.pos[B.LeftArm], fk.pos[B.RightArm]) / 2;
        for (const hand of [B.LeftHand, B.RightHand]) {
          const h = inFrameOf(fk, hand, B.Head), c = inFrameOf(fk, hand, B.Spine2);
          assert.ok(Math.abs(h[0]) > half, `shake: fist ${Math.abs(h[0]).toFixed(3)} m beside the head (shoulders ${half.toFixed(3)}) at ${t.toFixed(2)} s`);
          assert.ok(c[2] > -0.05, `shake: fist ${c[2].toFixed(3)} m in front of the chest at ${t.toFixed(2)} s`);
          assert.ok(fk.pos[hand][1] < fk.pos[B.Head][1] + 0.08, `shake: fist not overhead at ${t.toFixed(2)} s`);
          assert.ok(fk.pos[hand][1] > fk.pos[B.Spine2][1], `shake: fist above the chest at ${t.toFixed(2)} s`);
        }
      }
    }
    // The default cheer throws both arms up in a V.
    {
      const { rig, clips } = clipsFor(rigKey, "dummy");
      clips.sample("cheer", clips.get("cheer").duration * 0.5, pose);
      poseFK(rig, pose, fk);
      for (const hand of [B.LeftHand, B.RightHand]) assert.ok(fk.pos[hand][1] > fk.pos[B.Head][1], "V: hands above the head");
    }
  });

  test(`${rigKey}: the hat doff's hand goes to the top of the head, and the peak is marked`, () => {
    // Stook's signature is now Strike a Light; the hat doff is still a signature a profile can name.
    const rig = makeRig(RIGS[rigKey]), clips = makeClips(rig, { ...PROFILES.hero, signature: "hatTip" });
    const clip = clips.get("signature");
    assert.equal(clip.move, "hatTip");
    const pose = makePose(), fk = makeFK();
    clips.sample("signature", clip.duration * 0.19, pose); // the hat lifted clear of the head
    poseFK(rig, pose, fk);
    const v = inFrameOf(fk, B.RightHand, B.Head);
    assert.ok(v[1] > rig.crown, `wrist ${v[1].toFixed(3)} m above the head joint (crown ${rig.crown.toFixed(3)})`);
    // The IK aims the middle of the hand at the brim, so the wrist sits up to half a hand away.
    const off = Math.hypot(v[0], v[2]);
    assert.ok(off < 0.06 + 0.6 * rig.hand, `wrist ${off.toFixed(3)} m off the head's axis (hand ${rig.hand.toFixed(3)} m)`);
    // Strike a Light from the moves (plant, climb, hang, then the burst) peaks later: up to 0.75.
    for (const key of PROFILE_KEYS) {
      const sig = clipsFor(rigKey, key).clips.get("signature"), late = strikeMoves(key) ? 0.75 : 0.6;
      assert.ok(sig.marks.peak > 0.15 * sig.duration && sig.marks.peak < late * sig.duration, `${key}: peak at ${sig.marks.peak} of ${sig.duration}`);
    }
  });
}
