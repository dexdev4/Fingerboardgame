// The clip kit (web/js/chars: clips.js makeClips, animator.js, profiles.js, and the moves.js and
// undead.js stubs) under node, without three.js:
//   - clip makers (moves.js, undead.js, `extra`) add clips through the same puppet and may
//     replace a built-in one; their definitions are checked once; the stubs make nothing yet;
//   - the zombies' keys have profiles (the base with undead.js's overrides);
//   - every clip has `snaps`; the acting channels grip, cup, hang and alert exist (0..1, 0 in
//     every built-in clip; in range in Stook's moves, whose staff hold goes up to 2);
//   - a carry layer takes the arms over on its `over` clips only, by its weight: the hands reach
//     its points, its acting channels follow, it rides the chest in its `ride` clips and jolts
//     back over a hit's snap window; at weight 0 nothing changes;
//   - the animator eases the layers in and out (`carry`), starts a clip part way (`at`, marks
//     before it never pass) and takes a per-call arm fade (`armFade`);
//   - update() with a carry layer and an `at` start allocates nothing.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { ARM_FADE, CARRY_RATE, createAnimator } from "../../web/js/chars/animator.js";
import { figureFromModel } from "../../web/js/chars/cast.js";
import { A, ACT, B, BONES, DEFAULT_REST, makeClips, makeFK, makePose, makeRig, poseFK } from "../../web/js/chars/clips.js";
import { ENEMIES } from "../../web/js/chars/enemies.js";
import { moveClips } from "../../web/js/chars/moves.js";
import { PROFILES, mergeProfile, profileFor } from "../../web/js/chars/profiles.js";
import { DEG, qangle, qrot, qrotInv, smooth } from "../../web/js/chars/quat.js";
import { UNDEAD, undeadClips } from "../../web/js/chars/undead.js";

const BUILT_IN = ["cheer", "fall", "hurt", "idle", "jump", "land", "run", "signature", "sneak", "walk"];
const ARMS = ["Shoulder", "Arm", "ForeArm", "Hand"].flatMap((b) => ["Left" + b, "Right" + b]).map((n) => B[n]);
const LEFT_ARM = ["LeftShoulder", "LeftArm", "LeftForeArm", "LeftHand"].map((n) => B[n]);
const RIGHT_ARM = ["RightShoulder", "RightArm", "RightForeArm", "RightHand"].map((n) => B[n]);

// A test character: the default rest with a flame anchor in front of the chest joint.
const CHEST_Y = DEFAULT_REST.Hips[1] + DEFAULT_REST.Spine[1] + DEFAULT_REST.Spine1[1] + DEFAULT_REST.Spine2[1];
const INFO = { anchors: { flame: { rest: [0, CHEST_Y, 0.12], bone: "Spine2" } } };
const rig = makeRig(DEFAULT_REST, INFO);

// Test carry layers (the hero's real ones are moves.js/profiles.js work): a staff held in both
// hands in front of the hips, and a mitt cupped over the flame.
const FRONT = [0.05, 0.22, 0.42], REAR = [-0.17, 0.1, 0.25];
const STAFF_CARRY = {
  over: ["idle", "walk", "sneak", "jump", "fall", "land", "hurt"],
  ride: ["jump", "fall", "land", "hurt"],
  arms: {
    left: { frame: "hips", at: FRONT, pole: [1, -0.3, -0.4] },
    right: { frame: "hips", at: REAR, pole: [-1, -0.2, -0.6] },
  },
  act: { draw: 1, grip: 1 },
  jolt: { tip: 15, back: 0.05 },
};
const CUP_AT = [0, 0, 0.06];
const CUP_CARRY = { over: ["idle", "walk", "sneak"], arms: { left: { anchor: "flame", at: CUP_AT, pole: [1, -0.6, -0.2], out: 25, elbow: 100 } }, act: { cup: 1 } };
const P = mergeProfile(PROFILES.dummy, { carry: { staff: STAFF_CARRY, cup: CUP_CARRY } });

/** The middle of a hand (where a reach puts it) after poseFK, in the figure's space. */
function handMid(fk, side) {
  const fa = side ? B.RightForeArm : B.LeftForeArm, e = fk.pos[fa], w = fk.pos[fa + 1], s = 1 + (rig.hand * 0.5) / rig.foreArm;
  return [e[0] + (w[0] - e[0]) * s, e[1] + (w[1] - e[1]) * s, e[2] + (w[2] - e[2]) * s];
}
/** A point given in the hips' frame (from the hips joint) in the figure's space. */
function fromHips(pose, p) {
  const v = qrot([0, 0, 0], pose.q[B.Hips], p);
  return [pose.hips[0] + v[0], pose.hips[1] + v[1], pose.hips[2] + v[2]];
}
/** A point given in the chest's frame (from the chest joint) in the figure's space. */
function fromChest(fk, p) {
  const v = qrot([0, 0, 0], fk.rot[B.Spine2], p);
  return [fk.pos[B.Spine2][0] + v[0], fk.pos[B.Spine2][1] + v[1], fk.pos[B.Spine2][2] + v[2]];
}
/** A figure-space point in the chest's frame. */
function inChest(fk, p) {
  const c = fk.pos[B.Spine2];
  return qrotInv([0, 0, 0], fk.rot[B.Spine2], [p[0] - c[0], p[1] - c[1], p[2] - c[2]]);
}
const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const samePose = (a, b, bones = BONES.map((_, i) => i)) => bones.every((i) => a.q[i].every((x, k) => x === b.q[i][k]));

/** A plain object shaped like makeFigure()'s result (as in animator.test.js). */
function fakeFigure(rest = DEFAULT_REST, info = INFO) {
  const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
  const q4 = () => ({ x: 0, y: 0, z: 0, w: 1, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } });
  const parents = {
    Spine: "Hips", Spine1: "Spine", Spine2: "Spine1", Neck: "Spine2", Head: "Neck",
    LeftShoulder: "Spine2", LeftArm: "LeftShoulder", LeftForeArm: "LeftArm", LeftHand: "LeftForeArm",
    RightShoulder: "Spine2", RightArm: "RightShoulder", RightForeArm: "RightArm", RightHand: "RightForeArm",
    LeftUpLeg: "Hips", LeftLeg: "LeftUpLeg", LeftFoot: "LeftLeg", LeftToeBase: "LeftFoot",
    RightUpLeg: "Hips", RightLeg: "RightUpLeg", RightFoot: "RightLeg", RightToeBase: "RightFoot",
  };
  const bones = {}, restOut = {};
  for (const name of BONES) {
    bones[name] = { name, quaternion: q4(), position: v3(...rest[name]), parent: parents[name] ? bones[parents[name]] : null };
    restOut[name] = v3(...rest[name]);
  }
  return { key: "fake", root: { position: v3(), quaternion: q4(), scale: v3(1, 1, 1) }, bones, rest: restOut, info: { bones: [...BONES], height: 1.7, ...info } };
}

/** Test clips made through the kit: a string of marks, two arm poses, a hand reach, a gait. */
function testMaker(kit) {
  const { st, stand, finish, arm } = kit;
  return {
    string: {
      name: "string", duration: 0.6, loop: false, marks: { early: 0.1, mid: 0.3, late: 0.45 },
      fill() {
        stand(st);
      },
    },
    guardA: {
      name: "guardA", duration: 1, loop: false,
      fill() {
        stand(st);
        arm(st, 0, { out: 20, fwd: 10, elbow: 30, in: 40 });
        arm(st, 1, { out: 20, fwd: 10, elbow: 30, in: 40 });
      },
    },
    jabB: {
      name: "jabB", duration: 1, loop: false, snaps: [[0, 0.1]],
      fill() {
        stand(st);
        arm(st, 0, { out: 60, fwd: 70, elbow: 90, in: 70 });
        arm(st, 1, { out: 50, fwd: -30, elbow: 20, in: 20 });
      },
    },
    poke: {
      name: "poke", duration: 0.5, loop: false,
      sample(t, pose) {
        stand(st);
        kit.reachTo(st, 1, kit.smooth(t / 0.5), -0.12, 0.05, 0.42);
        return finish(st, pose);
      },
    },
    trot: kit.gaitClip("trot", { period: 0.8, step: 0.9 }),
  };
}

// ---- Clip makers ---------------------------------------------------------------------------------

test("kit: a maker's clips join the set and a same-named one replaces the built-in", () => {
  let seen = null;
  const maker = (kit, profile) => {
    seen = { kit, profile };
    return {
      ...testMaker(kit),
      cheer: {
        name: "cheer", duration: 1.2, loop: false, marks: { peak: 0.6 },
        fill() {
          kit.stand(kit.st);
          kit.st.act[A.joy] = 0.5;
        },
      },
    };
  };
  const set = makeClips(rig, PROFILES.dummy, null, [maker]);
  assert.ok(seen.profile === PROFILES.dummy, "the maker gets the profile");
  for (const k of ["B", "BONES", "ACT", "A", "rig", "profile", "st", "newPose", "gait", "gaitClip", "stand", "finish", "fill", "sample", "arm", "reachTo", "reachHips", "feet", "ease", "smooth", "smoothstep", "lerp", "clamp", "sec", "anchors"]) {
    assert.ok(k in seen.kit, `kit.${k}`);
  }
  assert.equal(seen.kit.sec(30), 0.5);
  assert.ok(seen.kit.rig === rig);
  assert.deepEqual(seen.kit.anchors.flame.map((x) => +x.toFixed(9)), [0, 0, 0.12], "anchors from the chest joint");
  for (const c of [...BUILT_IN, "string", "guardA", "jabB", "poke", "trot"]) assert.ok(set.names.includes(c), c);
  assert.equal(set.names.filter((n) => n === "cheer").length, 1);
  // The replacement plays, with its own length and marks.
  const pose = makePose();
  set.sample("cheer", 0.6, pose);
  assert.equal(pose.act[A.joy], 0.5);
  assert.equal(set.get("cheer").duration, 1.2);
  assert.deepEqual(set.get("cheer").marks, { peak: 0.6 });
  // Defaults on a maker's clip.
  const s = set.get("string");
  assert.equal(s.loop, false);
  assert.equal(s.speed, 0);
  assert.deepEqual(s.snaps, []);
  assert.deepEqual(set.get("jabB").snaps, [[0, 0.1]]);
  // A reach made through the kit gets there: the right hand at its chest-frame point.
  const fk = makeFK();
  poseFK(rig, set.sample("poke", 0.5, pose), fk);
  assert.ok(dist(handMid(fk, 1), fromChest(fk, [-0.12, 0.05, 0.42])) < 0.015, "poke reaches");
  // A built-in gait through the kit, and a new one planned the same way.
  assert.equal(seen.kit.gait("walk").speed, set.get("walk").speed);
  assert.equal(seen.kit.gait("walk").period, set.get("walk").duration);
  const trot = set.get("trot");
  assert.ok(trot.loop && trot.gait && trot.speed > 0.3 && Math.abs(trot.duration - 0.8) < 1e-9, `trot ${trot.speed}`);
  for (let i = 0; i <= 24; i++) {
    set.sample("trot", (i / 24) * trot.duration, pose);
    assert.ok(pose.q.every((q) => q.every(Number.isFinite) && Math.abs(Math.hypot(...q) - 1) < 1e-9));
  }
  assert.throws(() => seen.kit.gait("canter"), /No gait/);
  // Definitions are checked when the set is made.
  assert.throws(() => makeClips(rig, PROFILES.dummy, null, [() => ({ bad: { duration: 0, fill() {} } })]), /duration/);
  assert.throws(() => makeClips(rig, PROFILES.dummy, null, [() => ({ bad: { duration: 1 } })]), /sample/);
});

test("kit: the stubs, the moves and undead switches, and the zombies' profiles", () => {
  let kit = null;
  const grab = (k) => {
    kit = k;
    return {};
  };
  const hero = makeClips(rig, PROFILES.hero, null, [grab]);
  const made = { moves: Object.keys(moveClips(kit, PROFILES.hero)), undead: Object.keys(undeadClips(kit, PROFILES.hero)) };
  assert.ok(UNDEAD && typeof UNDEAD === "object");
  // The switches: a profile with `moves` and `undead` gets their clips on top of the built-ins.
  const both = makeClips(rig, mergeProfile(PROFILES.hero, { moves: PROFILES.hero.moves || {}, undead: PROFILES.hero.undead || {} }));
  assert.deepEqual([...both.names].sort(), [...new Set([...hero.names, ...made.moves, ...made.undead])].sort());
  // Every enemy has a profile: the base with undead.js's overrides, found by the enemy's key.
  for (const e of ENEMIES) {
    const p = profileFor(e.key);
    assert.ok(p === PROFILES[e.profile], e.key);
    assert.equal(p.key, e.profile);
    assert.deepEqual(p, mergeProfile(PROFILES.dummy, { ...UNDEAD[e.profile], key: e.profile }));
    const set = makeClips(rig, p);
    const pose = makePose();
    for (const name of set.names) {
      const c = set.get(name);
      for (let i = 0; i <= 8; i++) {
        set.sample(name, (i / 8) * c.duration, pose);
        assert.ok(pose.q.every((q) => q.every(Number.isFinite)) && pose.hips.every(Number.isFinite), `${e.key} ${name}`);
      }
    }
  }
  // The cast keys are unchanged.
  assert.ok(profileFor("stook") === PROFILES.hero && profileFor("pomp") === PROFILES.vampire && profileFor("woolgather") === PROFILES.werewolf);
  assert.ok(profileFor("someone") === PROFILES.dummy);
  // mergeProfile: objects merge, arrays and values replace, nothing is changed in place.
  const base = { a: 1, o: { x: 1, y: [1, 2] } }, out = mergeProfile(base, { o: { y: [3] }, z: 2 });
  assert.deepEqual(out, { a: 1, o: { x: 1, y: [3] }, z: 2 });
  assert.deepEqual(base, { a: 1, o: { x: 1, y: [1, 2] } });
});

test("kit: every clip has snaps; the channels grip, cup, hang and alert are 0 in the built-in clips", () => {
  assert.deepEqual(ACT.slice(0, 20), ["hurt", "startle", "air", "impact", "squat", "joy", "charge", "burst", "dark", "gape", "rise", "hunger", "glare", "hush", "hitch", "lull", "fuss", "hold", "draw", "look"], "the old channels keep their places");
  for (const n of ["grip", "cup", "hang", "alert"]) assert.ok(A[n] >= 20, n);
  const pose = makePose();
  assert.equal(pose.act.length, ACT.length);
  for (const pk of Object.keys(PROFILES)) {
    const P = PROFILES[pk], set = makeClips(rig, P);
    // Stook's moves (moves.js: the clips it adds, and the signature when the profile names
    // "strike") use the new channels: within 0..1 there, and the staff's hold within 0..2 (2 is
    // the planted shaft). Every built-in clip keeps them at 0.
    const plain = P.moves ? new Set(makeClips(rig, { ...P, moves: undefined }).names) : null;
    const fromMoves = (name) => !!plain && (!plain.has(name) || (name === "signature" && P.signature === "strike"));
    for (const name of set.names) {
      const c = set.get(name), moved = fromMoves(name);
      assert.ok(Array.isArray(c.snaps), `${pk} ${name} snaps`);
      for (const [a, b] of c.snaps) assert.ok(a >= 0 && a < b && b <= c.duration + 1 / 60, `${pk} ${name} snap [${a}, ${b}]`);
      for (let i = 0; i <= 6; i++) {
        set.sample(name, (i / 6) * c.duration, pose);
        for (const n of ["grip", "cup", "hang", "alert"]) {
          if (moved) assert.ok(pose.act[A[n]] >= 0 && pose.act[A[n]] <= 1, `${pk} ${name} ${n} ${pose.act[A[n]]}`);
          else assert.equal(pose.act[A[n]], 0, `${pk} ${name} ${n}`);
        }
        if (moved) assert.ok(pose.act[A.hold] >= 0 && pose.act[A.hold] <= 2, `${pk} ${name} hold ${pose.act[A.hold]}`);
      }
    }
    assert.ok(set.get("jump").snaps.length && set.get("hurt").snaps.length, "the jump's push and the hurt's jolt");
  }
  // Clamped to 0..1 like the other channels.
  const set = makeClips(rig, PROFILES.dummy, null, [(kit) => ({
    over: { name: "over", duration: 1, fill: (t) => {
      kit.stand(kit.st);
      kit.st.act[A.grip] = 1.7;
      kit.st.act[A.alert] = -0.4;
    } },
  })]);
  set.sample("over", 0.5, pose);
  assert.equal(pose.act[A.grip], 1);
  assert.equal(pose.act[A.alert], 0);
  // The animator reports snaps too.
  const anim = createAnimator(fakeFigure(), PROFILES.hero);
  assert.deepEqual(anim.info("walk").snaps, []);
  assert.ok(anim.info("hurt").snaps.length > 0);
});

// ---- The carry layer -----------------------------------------------------------------------------

test("carry: the layer takes the arms over on its own clips, by its weight", () => {
  const set = makeClips(rig, P), plain = makeClips(rig, PROFILES.dummy);
  assert.deepEqual(set.carries, ["staff", "cup"]);
  assert.deepEqual(plain.carries, []);
  const a = makePose(), b = makePose(), fk = makeFK();
  const W = (s, c) => Float64Array.of(s, c);
  // At weight 0 (or no weights) nothing changes, nor on a clip the layer does not list.
  for (const name of BUILT_IN) {
    const c = set.get(name);
    for (let i = 0; i <= 10; i++) {
      const t = (i / 10) * c.duration;
      plain.sample(name, t, a);
      set.sample(name, t, b, W(0, 0));
      assert.ok(samePose(a, b), `${name} at weight 0`);
      if (!STAFF_CARRY.over.includes(name)) {
        set.sample(name, t, b, W(1, 0));
        assert.ok(samePose(a, b) && b.act[A.draw] === a.act[A.draw], `${name} is not under the staff`);
      }
      if (!CUP_CARRY.over.includes(name)) {
        set.sample(name, t, b, W(0, 1));
        assert.ok(samePose(a, b), `${name} is not under the cup`);
      }
    }
  }
  // At weight 1 the hands are on their points, whatever the walk or the idle does.
  for (const name of ["walk", "idle", "sneak"]) {
    const c = set.get(name);
    let worst = 0;
    for (let i = 0; i <= 40; i++) {
      set.sample(name, (i / 40) * c.duration, b, W(1, 0));
      poseFK(rig, b, fk);
      worst = Math.max(worst, dist(handMid(fk, 0), fromHips(b, FRONT)), dist(handMid(fk, 1), fromHips(b, REAR)));
      assert.equal(b.act[A.draw], 1);
      assert.equal(b.act[A.grip], 1);
    }
    assert.ok(worst < 0.015, `${name}: hands ${(worst * 100).toFixed(1)} cm off the staff`);
  }
  // Half way, half way there (on the way from the clip's own hand).
  const t = 0.3 * set.get("walk").duration;
  const off = (w) => {
    set.sample("walk", t, b, W(w, 0));
    poseFK(rig, b, fk);
    return dist(handMid(fk, 0), fromHips(b, FRONT));
  };
  assert.ok(off(0) > off(0.5) && off(0.5) > off(1) && b.act[A.grip] === 1);
  set.sample("walk", t, b, W(0.5, 0));
  assert.equal(b.act[A.grip], 0.5);
  // The cup: the left mitt over the flame; the right arm is the clip's own, untouched.
  for (const name of ["sneak", "walk"]) {
    const c = set.get(name);
    let worst = 0;
    for (let i = 0; i <= 40; i++) {
      const tt = (i / 40) * c.duration;
      set.sample(name, tt, b, W(0, 1));
      plain.sample(name, tt, a);
      poseFK(rig, b, fk);
      worst = Math.max(worst, dist(handMid(fk, 0), fromChest(fk, [0, 0, 0.12 + CUP_AT[2]])));
      assert.ok(samePose(a, b, RIGHT_ARM), `${name}: the right arm is the clip's`);
      assert.equal(b.act[A.cup], 1);
    }
    assert.ok(worst < 0.02, `${name}: mitt ${(worst * 100).toFixed(1)} cm off the flame`);
  }
});

test("carry: the hands ride the chest in its `ride` clips and jolt back over a hit's snap window", () => {
  const set = makeClips(rig, P);
  const pose = makePose(), fk = makeFK(), W = Float64Array.of(1, 0);
  // Where the points ride: through the resting posture, into the chest's frame.
  set.sample("idle", 0, pose, null);
  // In the jump and the fall the hands stay put on the chest while the body bends.
  for (const name of ["jump", "fall"]) {
    const c = set.get(name);
    let first = null, worst = 0;
    for (let i = 0; i <= 30; i++) {
      set.sample(name, (i / 30) * c.duration, pose, W);
      poseFK(rig, pose, fk);
      const p = [inChest(fk, handMid(fk, 0)), inChest(fk, handMid(fk, 1))];
      first ??= p;
      worst = Math.max(worst, dist(p[0], first[0]), dist(p[1], first[1]));
    }
    assert.ok(worst < 0.015, `${name}: the hands move ${(worst * 100).toFixed(1)} cm on the chest`);
  }
  // The hurt: over its snap window the line turns back and comes 5 cm toward the body, then eases back.
  const hurt = set.get("hurt"), [s0, s1] = hurt.snaps[0];
  const mid = (t) => {
    set.sample("hurt", t, pose, W);
    poseFK(rig, pose, fk);
    const l = inChest(fk, handMid(fk, 0)), r = inChest(fk, handMid(fk, 1));
    return { mid: [(l[0] + r[0]) / 2, (l[1] + r[1]) / 2, (l[2] + r[2]) / 2], l, r };
  };
  const calm = mid(hurt.duration), peak = mid(s1), start = mid(s0);
  assert.ok(dist(start.mid, calm.mid) < 0.01, "no jolt before the window");
  const back = calm.mid[2] - peak.mid[2];
  assert.ok(back > 0.035 && back < 0.07, `the line comes ${(back * 100).toFixed(1)} cm toward the body`);
  // Tipped back: the front hand rises against the rear one.
  const rise = (peak.l[1] - peak.r[1]) - (calm.l[1] - calm.r[1]);
  assert.ok(rise > 0.02, `the front end rises ${(rise * 100).toFixed(1)} cm`);
  assert.ok(dist(mid(s1 + 0.31).mid, calm.mid) < 0.01, "eased back by `relax`");
});

test("carry: the animator eases the layers in and out, and the arms never jump", () => {
  const figure = fakeFigure();
  const anim = createAnimator(figure, P);
  assert.deepEqual(anim.carries, ["staff", "cup"]);
  anim.play("walk", { fade: 0 });
  anim.update(1 / 60);
  const last = ARMS.map((i) => [...anim.output.q[i]]);
  let worst = 0;
  const step = (n) => {
    for (let k = 0; k < n; k++) {
      anim.update(1 / 60);
      ARMS.forEach((i, j) => {
        worst = Math.max(worst, qangle(anim.output.q[i], last[j]) / DEG);
        last[j].splice(0, 4, ...anim.output.q[i]);
      });
    }
  };
  const near = (x, y) => Math.abs(x - y) < 1e-9;
  assert.equal(anim.carryWeight("staff"), 0);
  anim.carry("staff"); // CARRY_RATE: 0 → 1 in 1/CARRY_RATE s along a smoothstep
  assert.equal(anim.carryWeight("staff"), 0, "nothing until time passes");
  const half = Math.round(30 / CARRY_RATE);
  step(half);
  assert.ok(near(anim.carryWeight("staff"), smooth((half / 60) * CARRY_RATE)), `${anim.carryWeight("staff")}`);
  anim.carry("staff"); // asking again does not restart the ease
  step(Math.ceil(60 / CARRY_RATE) - half);
  assert.ok(near(anim.carryWeight("staff"), 1));
  assert.equal(anim.output.act[A.grip], 1);
  // Switching: one eases out as the other eases in.
  anim.carry("cup");
  step(5);
  assert.ok(anim.carryWeight("staff") < 1 && anim.carryWeight("staff") > 0 && anim.carryWeight("cup") > 0);
  step(20);
  assert.ok(near(anim.carryWeight("staff"), 0) && near(anim.carryWeight("cup"), 1));
  assert.equal(anim.output.act[A.cup], 1);
  // To a part weight; let go of everything; a name the profile lacks only lets go.
  anim.carry("cup", 0.4, 3);
  step(30);
  assert.ok(near(anim.carryWeight("cup"), 0.4));
  anim.carry(null);
  step(30);
  assert.ok(near(anim.carryWeight("cup"), 0) && near(anim.carryWeight("staff"), 0));
  anim.carry("staff");
  step(30);
  anim.carry("lantern");
  step(30);
  assert.equal(anim.carryWeight("staff"), 0);
  assert.equal(anim.carryWeight("lantern"), 0);
  assert.ok(worst < 15, `the arms turn up to ${worst.toFixed(1)}° a frame while the layers ease`);
  // Infinity: at once, with no update needed for the weight.
  anim.carry("staff", 1, Infinity);
  assert.equal(anim.carryWeight("staff"), 1);
  // pose() lays the layers over its clip too.
  const fk = makeFK();
  poseFK(rig, anim.pose("walk", 0.2), fk);
  assert.ok(dist(handMid(fk, 0), fromHips(anim.output, FRONT)) < 0.015);
  // A layer's own `rate` is its default.
  const fast = createAnimator(fakeFigure(), mergeProfile(P, { carry: { cup: { rate: 12 } } }));
  fast.carry("cup");
  for (let k = 0; k < 5; k++) fast.update(1 / 60);
  assert.ok(near(fast.carryWeight("cup"), 1), `${fast.carryWeight("cup")}`);
  // A profile without layers: carry() is harmless.
  const bare = createAnimator(fakeFigure(), PROFILES.dummy);
  assert.deepEqual(bare.carries, []);
  assert.ok(bare.carry("staff") === bare);
  bare.update(1 / 60);
  assert.equal(bare.carryWeight("staff"), 0);
});

// ---- play(): at, armFade -------------------------------------------------------------------------

test("play: `at` starts a clip part way and the marks before it never pass", () => {
  const anim = createAnimator(fakeFigure(), PROFILES.dummy, { extra: [testMaker] });
  const heard = [];
  anim.onMark = (m, c) => heard.push(c + ":" + m);
  anim.update(1 / 60);
  // From the start every mark passes, in order.
  anim.play("string", { fade: 0, restart: true });
  for (let i = 0; i < 45; i++) anim.update(1 / 60);
  assert.deepEqual(heard.filter((h) => h.startsWith("string")), ["string:early", "string:mid", "string:late"]);
  // From `at`: a mark right at it passes on the first update; those before it never do.
  heard.length = 0;
  anim.play("string", { fade: 0.05, restart: true, at: 0.3 });
  assert.equal(anim.time, 0.3);
  for (let i = 0; i < 45; i++) anim.update(1 / 60);
  assert.deepEqual(heard, ["string:mid", "string:late"]);
  // A one-shot holds `at` within its length; a loop wraps it.
  anim.play("string", { fade: 0, restart: true, at: 5 });
  assert.equal(anim.time, 0.6);
  const walk = anim.info("walk");
  anim.play("walk", { fade: 0.2, at: walk.duration * 1.25 });
  assert.ok(Math.abs(anim.time - walk.duration * 0.25) < 1e-9);
  // Ignored when the call only updates the clip that is playing.
  anim.update(0.1);
  const t = anim.time;
  anim.play("walk", { at: 0.01 });
  assert.equal(anim.time, t);
  // A step mark exactly at `at` in a loop passes once.
  heard.length = 0;
  anim.play("walk", { fade: 0, restart: true, at: walk.marks.stepR });
  anim.update(1 / 60);
  assert.deepEqual(heard, ["walk:stepR"]);
});

test("play: `armFade` sets the arms' fade; without it the floor holds", () => {
  const anim = createAnimator(fakeFigure(), PROFILES.dummy, { extra: [testMaker] });
  const set = makeClips(rig, PROFILES.dummy, null, [testMaker]), target = makePose();
  /** The worst arm bone's angle (°) from the clip's own pose at the animator's time. */
  const fromTarget = () => {
    set.sample(anim.current, anim.time, target);
    return Math.max(...ARMS.map((i) => qangle(anim.output.q[i], target.q[i]) / DEG));
  };
  const cut = (opts, frames) => {
    anim.play("guardA", { fade: 0, restart: true });
    for (let i = 0; i < 30; i++) anim.update(1 / 60);
    anim.play("jabB", { restart: true, ...opts });
    const out = [];
    for (let i = 0; i < frames; i++) {
      anim.update(1 / 60);
      out.push(fromTarget());
    }
    return out;
  };
  // armFade 0.05: the arms are there in three frames, with the body.
  const quick = cut({ fade: 0.05, armFade: 0.05 }, 4);
  assert.ok(quick[1] > 1, `not there at frame 2 (${quick[1].toFixed(2)}°)`);
  assert.ok(quick[2] < 0.05 && quick[3] < 1e-3, `there by frame 3 (${quick[2].toFixed(3)}°, ${quick[3]})`);
  // Without it: ARM_FADE (0.2 s) for the arms.
  const slow = cut({ fade: 0.05 }, Math.round(ARM_FADE * 60) + 1);
  assert.ok(slow[2] > 5, `still on the way at frame 3 (${slow[2].toFixed(1)}°)`);
  assert.ok(slow[Math.round(ARM_FADE * 60)] < 1e-3, "there at ARM_FADE");
  // armFade never shorter than the body's fade.
  const floor = cut({ fade: 0.1, armFade: 0.01 }, 7);
  assert.ok(floor[2] > 1 && floor[6] < 1e-3, "the arms take the body's 0.1 s");
});

// ---- Marks reach the acting layer -----------------------------------------------------------------

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
test("play: marks reach the acting layer's onMark too", { skip: !existsSync(join(DIR, "stook.glb")) && "stook.glb is not baked" }, async () => {
  const buf = readFileSync(join(DIR, "stook.glb"));
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
  const figure = figureFromModel("stook", { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} });
  const anim = createAnimator(figure, PROFILES.hero, { extra: [testMaker] });
  assert.ok(anim.acting, "Stook has an acting layer");
  const own = [], acted = [];
  anim.onMark = (m) => own.push(m);
  anim.acting.onMark = (m, c) => acted.push(c + ":" + m);
  anim.play("string", { fade: 0, restart: true, at: 0.2 });
  for (let i = 0; i < 40; i++) anim.update(1 / 60);
  assert.deepEqual(acted, ["string:mid", "string:late"]);
  assert.deepEqual(own, ["mid", "late"]);
  delete anim.acting.onMark;
});

// ---- No allocation -------------------------------------------------------------------------------

test("kit: update() with a carry layer and `at` starts allocates nothing", async () => {
  const figure = fakeFigure();
  const anim = createAnimator(figure, P, { extra: [testMaker] });
  const outputQ = anim.output.q;
  const opts = {
    walk: { fade: 0.2 }, hurt: { fade: 0.05, once: true, restart: true, at: 0.05 },
    jab: { fade: 0.05, armFade: 0.05, once: true, restart: true, at: 1 / 30 }, sneak: { fade: 0.2, at: 0.4 },
  };
  const cycle = (frames, extra) => {
    for (let i = 0; i < frames; i++) {
      const k = i % 240;
      if (k === 0) anim.play("walk", opts.walk).carry("staff");
      if (k === 50) anim.play("hurt", opts.hurt);
      if (k === 100) anim.play("jabB", opts.jab);
      if (k === 130) anim.play("sneak", opts.sneak).carry("cup", 1, 4);
      if (k === 200) anim.carry(null);
      figure.root.position.z += 0.02;
      anim.update(1 / 60);
      if (extra) extra(i);
    }
  };
  anim.onMark = () => {};
  cycle(4800); // warm up every path
  const session = new Session();
  session.connect();
  const objects = async (frames, extra) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extra);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/chars/") ? "chars" : url.includes("kit.test") ? "test" : inside;
      where.set(node.id, own);
      for (const child of node.children) walk(child, own);
    })(profile.head, null);
    const count = { chars: 0, test: 0 };
    for (const s of profile.samples) {
      const own = where.get(s.nodeId);
      if (own && s.size >= 40) count[own]++;
    }
    return count;
  };
  const frames = 960;
  const clean = await objects(frames);
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  assert.ok(clean.chars < frames / 4, `${clean.chars} objects over ${frames} frames`);
  assert.ok(anim.output.q === outputQ, "the output pose is reused");
});
