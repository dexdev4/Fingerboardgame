// The Unburied's clips (web/js/chars/undead.js) on the real models (laidout, thresher, gleaner),
// through the animator as the play screen drives them:
//   - every clip of the contract's §3.3 for each variant, with its length and marks from
//     play/frames.js (FOE_FRAMES, to 1/120 s);
//   - the shamble and the lurch at FOES' patrol and chase speeds (5%), the planted feet still
//     (and the Gleaner's planted hands);
//   - clean poses: finite, unit quaternions, no bone turning more than 30° (the hips moving more
//     than 10 cm) in a frame outside the clip's snaps, loops that join up;
//   - soles on the floor where it stands, nothing under the floor where it lies or climbs;
//   - the telegraphs read at 64 px/m: an arm raised 60° (or both 45°) by the armour (half the
//     telegraph when it has none) and still up when the hit comes; the Glean low with the right
//     arm drawn back 45°;
//   - the jaw: every attack asks for the full gape (act gape) only once the head is back (the
//     acting layer holds the jaw at `before` until the head is), so the jaw opens wide;
//   - grabHold's hands at the shoulders of a hero 0.55 m ahead;
//   - a profile with `undead: {}` (no variant) gets the Laid-Out's clips;
//   - posing every zombie clip allocates nothing.

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { Session } from "node:inspector/promises";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { createAnimator } from "../../web/js/chars/animator.js";
import { figureFromModel } from "../../web/js/chars/cast.js";
import { A, B, BONES, DEFAULT_REST, makeClips, makeFK, makePose, makeRig, poseFK, soleLow } from "../../web/js/chars/clips.js";
import { PROFILES } from "../../web/js/chars/profiles.js";
import { qangle, qrot } from "../../web/js/chars/quat.js";
import { UNDEAD } from "../../web/js/chars/undead.js";
import { FOE_FRAMES, FOE_TIMERS, attackTotal } from "../../web/js/play/frames.js";
import { FOES } from "../../web/js/play/foes.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
const KEYS = ["laidout", "thresher", "gleaner"];
const sec = (f) => f / 60;
const DEGS = 180 / Math.PI;

/** §3.3: the clips every variant has, its two attacks, and the Gleaner's gnaw. */
const COMMON = ["idle", "shamble", "lurch", "suspicious", "search", "sniff", "groan", "grabHold", "drag", "flinch", "stagger", "fall", "down", "getUp", "blind", "collapse", "climb", "sleep", "wake"];
const ATTACKS = { laidout: ["swipe", "grab"], thresher: ["overhead", "shove"], gleaner: ["rake", "glean"] };
const LOOPS = new Set(["idle", "shamble", "lurch", "suspicious", "search", "grabHold", "down", "blind", "sleep"]);
/** Clips that lie on the floor or go over a fence (the rest stand: a sole stays down). */
const FLOOR = new Set(["fall", "down", "getUp", "sleep", "wake", "collapse", "climb"]);
const clipsOf = (key) => [...COMMON, ...ATTACKS[key], ...(key === "gleaner" ? ["gnaw"] : [])];

/** Expected lengths (s): the attacks from attackTotal, the rest from FOE_FRAMES or §3.3 (the gaits: null, their period is free). */
function lengthOf(key, name) {
  const F = FOE_FRAMES[key];
  if (name === "shamble" || name === "lurch") return null;
  const fixed = { idle: 6, suspicious: 2, search: 4, groan: 0.8, grabHold: 0.9, blind: 1.6, sleep: 4 };
  if (name in fixed) return fixed[name];
  const frames = { sniff: F.sniff, drag: attackTotal(F.drag), flinch: F.flinch || 15, stagger: F.stagger, fall: F.fall, down: F.down, getUp: F.getUp, collapse: F.collapse, climb: F.climbFence, wake: F.wake, gnaw: F.glean?.gnaw };
  if (name in frames) return sec(frames[name]);
  return sec(attackTotal(F[name]));
}

// ---- The models ----------------------------------------------------------------------------------

const cache = new Map();
async function load(key) {
  if (cache.has(key)) return cache.get(key);
  const buf = readFileSync(join(DIR, key + ".glb"));
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
  const figure = figureFromModel(key, { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} });
  const anim = createAnimator(figure, PROFILES[key]);
  const out = { figure, anim, info: figure.info };
  cache.set(key, out);
  return out;
}
const missing = (key) => !existsSync(join(DIR, key + ".glb")) && `${key}.glb is not baked`;

/** The upper arm's direction (shoulder joint → elbow) after poseFK: [raise from hanging, drawn back behind the vertical] in degrees. */
function upperArm(fk, side, out = [0, 0]) {
  const a = fk.pos[side ? B.RightArm : B.LeftArm], e = fk.pos[side ? B.RightForeArm : B.LeftForeArm];
  const dx = e[0] - a[0], dy = e[1] - a[1], dz = e[2] - a[2], l = Math.hypot(dx, dy, dz);
  out[0] = Math.acos(-dy / l) * DEGS;
  out[1] = Math.atan2(-dz, -dy) * DEGS;
  return out;
}
/** A sole's three contact points (heel, ball, toe tip) after poseFK. */
const _v = [0, 0, 0];
function solePoints(rig, fk, side, out) {
  const foot = side ? B.RightFoot : B.LeftFoot, toe = foot + 1;
  for (let k = 0; k < 3; k++) {
    const bone = k ? toe : foot;
    if (k === 0) _v[0] = 0, _v[1] = -rig.ankleH, _v[2] = -rig.heelBack;
    else _v[0] = 0, _v[1] = -rig.toeH, _v[2] = k === 1 ? 0 : rig.toeLen;
    qrot(_v, fk.rot[bone], _v);
    for (let j = 0; j < 3; j++) out[k][j] = fk.pos[bone][j] + _v[j];
  }
  return out;
}
const points = () => [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
/** Where an arm's reach puts the hand (the kit's IK point): half a hand on from the wrist along the forearm. */
function handPoint(rig, fk, side, out) {
  const w = fk.pos[side ? B.RightHand : B.LeftHand], e = fk.pos[side ? B.RightForeArm : B.LeftForeArm];
  const dx = w[0] - e[0], dy = w[1] - e[1], dz = w[2] - e[2], k = (rig.hand * 0.5) / Math.hypot(dx, dy, dz);
  out[0] = w[0] + dx * k; out[1] = w[1] + dy * k; out[2] = w[2] + dz * k;
  return out;
}
const inSnap = (clip, t0, t1) => (clip.snaps || []).some(([a, b]) => t1 >= a - 1e-6 && t0 <= b + 1e-6);

// ---- Profiles ------------------------------------------------------------------------------------

test("undead: the zombies' profiles come from UNDEAD with their variant", () => {
  for (const key of KEYS) {
    assert.ok(UNDEAD[key], key);
    assert.equal(PROFILES[key].undead?.variant, key);
    assert.ok(PROFILES[key].springs.some((r) => r.match === "jaw" && r.jaw > 0), `${key}: a jaw rule`);
  }
  // The cloth tails (U3): the shroud's hem heavy and slow, the scarf light.
  const hem = PROFILES.laidout.springs.find((r) => /hem/.test(r.match)), scarf = PROFILES.gleaner.springs.find((r) => /scarf/.test(r.match));
  assert.ok(hem && scarf && hem.stiffness < scarf.stiffness && hem.gravity > scarf.gravity);
});

test("undead: a profile with `undead` and no variant gets the Laid-Out's clips", () => {
  const rig = makeRig(DEFAULT_REST, {});
  // The hero without his moves (moves.js would add Stook's own clips on top).
  const plain = makeClips(rig, { ...PROFILES.hero, moves: undefined, undead: {} }).names;
  const laidout = makeClips(rig, PROFILES.laidout).names;
  assert.deepEqual([...plain].sort(), [...laidout].sort());
  for (const name of ["swipe", "grab", ...COMMON]) assert.ok(plain.includes(name), name);
});

// ---- Per variant ---------------------------------------------------------------------------------

for (const key of KEYS) {
  const F = FOE_FRAMES[key], foe = FOES[key];

  test(`undead, ${key}: every clip of §3.3, its length and marks from FOE_FRAMES`, { skip: missing(key) }, async () => {
    const { anim } = await load(key);
    for (const name of clipsOf(key)) {
      const c = anim.info(name);
      assert.ok(c, `${key}: no ${name}`);
      assert.equal(!!c.loop, LOOPS.has(name), `${key} ${name}: loop`);
      const want = lengthOf(key, name);
      if (want !== null) assert.ok(Math.abs(c.duration - want) < 1 / 120, `${key} ${name}: ${c.duration} s, want ${want}`);
      assert.ok(Array.isArray(c.snaps), `${key} ${name}: snaps`);
      for (const [m, t] of Object.entries(c.marks)) assert.ok(t >= 0 && t <= c.duration + 1e-9, `${key} ${name}: mark ${m} at ${t}`);
    }
    assert.ok(!anim.info("gnaw") === (key !== "gleaner"), "only the Gleaner gnaws");
    // The attacks (and the drag): telegraph, armour, active (and the Rake's second), recovery, end.
    for (const name of [...ATTACKS[key], "drag"]) {
      const a = F[name], m = anim.info(name).marks, len = a.second ? a.second + a.active : a.active;
      const want = { telegraph: 0, armour: sec(a.armour), active: sec(a.telegraph), recovery: sec(a.telegraph + len), end: sec(attackTotal(a)) };
      if (a.second) want.second = sec(a.telegraph + a.second);
      for (const [k, v] of Object.entries(want)) assert.ok(Math.abs(m[k] - v) < 1 / 120, `${key} ${name}: mark ${k} ${m[k]}, want ${v}`);
    }
    if (key === "gleaner") {
      const m = anim.info("glean").marks;
      assert.ok(Math.abs(m.scuttle - sec(FOE_TIMERS.scuttleFrom)) < 1 / 120, "the scuttle starts with the sim's");
      assert.ok(Math.abs(m.hop - sec(F.glean.telegraph + F.glean.active)) < 1 / 120, "the hop back starts the recovery");
    }
    // A stagger cut short (a Crook, a stumble, shaken free) is steady on its feet by then.
    assert.ok(Math.abs(anim.info("stagger").marks.steady - sec(F.staggerCrook || FOE_TIMERS.stumble)) < 1 / 120);
    // The gaits mark their footfalls; the getUp marks its start.
    for (const g of ["shamble", "lurch"]) assert.ok("stepL" in anim.info(g).marks && "stepR" in anim.info(g).marks, g);
    assert.ok("getUp" in anim.info("getUp").marks);
  });

  test(`undead, ${key}: the shamble and the lurch at FOES' speeds, the planted feet still`, { skip: missing(key) }, async () => {
    const { anim, figure } = await load(key);
    const want = { shamble: foe.speed.patrol, lurch: foe.speed.chase, walk: foe.speed.patrol, run: foe.speed.chase };
    for (const [g, v] of Object.entries(want)) {
      const s = anim.speedOf(g);
      assert.ok(Math.abs(s - v) <= v * 0.05, `${key} ${g}: ${s.toFixed(3)} m/s, want ${v}`);
    }
    const fk = makeFK(), pts = [points(), points()], prev = [points(), points()], hands = [[0, 0, 0], [0, 0, 0]];
    // The Gleaner's planted hands (the reach's point) stand this high.
    poseFK(anim.rig, anim.pose("idle", 0), fk);
    const hp = [0, 0, 0], hand0 = handPoint(anim.rig, fk, 0, hp)[1];
    for (const g of ["shamble", "lurch"]) {
      anim.play(g, { fade: 0, restart: true });
      const v = anim.speedOf(g), dt = 1 / 240, n = Math.ceil(anim.info(g).duration / dt);
      // Each foot stands from its footfall (stepL at 0, stepR half way) for `duty` of the cycle; the
      // Laid-Out's swinging toes drag on the floor on purpose, so only the stance counts.
      const duty = PROFILES[key][g === "shamble" ? "walk" : "run"].duty, period = anim.info(g).duration;
      let z = 0, worst = 0, sum = 0, count = 0, hWorst = 0, hCount = 0;
      const hWas = [false, false];
      for (let i = 0; i <= n; i++) {
        z += v * dt;
        figure.root.position.z = z;
        anim.update(dt);
        poseFK(anim.rig, anim.output, fk);
        for (let s = 0; s < 2; s++) {
          solePoints(anim.rig, fk, s, pts[s]);
          const ph = (((i * dt) / period - 0.5 * s) % 1 + 1) % 1, stance = ph > 0.03 && ph < duty - 0.03;
          for (let k = 0; k < 3; k++) {
            // A point on the floor in two samples running is planted: its world speed must be ~0.
            const a = prev[s][k], b = pts[s][k];
            if (i > 0 && stance && a[1] < 0.002 && b[1] < 0.002) {
              const speed = Math.hypot(b[0] - a[0], b[2] + z - a[2]) / dt;
              worst = Math.max(worst, speed);
              sum += speed;
              count++;
            }
            a[0] = b[0]; a[1] = b[1]; a[2] = b[2] + z;
          }
          if (key === "gleaner") {
            // The Gleaner's hands are forelegs: low on the floor they stand still too.
            const h = handPoint(anim.rig, fk, s, hp), low = h[1] < hand0 + 0.003;
            if (hWas[s] && low) {
              hWorst = Math.max(hWorst, Math.hypot(h[0] - hands[s][0], h[2] + z - hands[s][2]) / dt);
              hCount++;
            }
            hWas[s] = low;
            hands[s][0] = h[0]; hands[s][2] = h[2] + z;
          }
        }
      }
      figure.root.position.z = 0;
      assert.ok(count > n * 0.4, `${key} ${g}: feet spend time on the floor`);
      assert.ok(worst < 0.15, `${key} ${g}: a planted foot slides at most ${worst.toFixed(3)} m/s`);
      assert.ok(sum / count < 0.01, `${key} ${g}: mean slip ${(sum / count).toFixed(4)} m/s`);
      if (key === "gleaner") {
        assert.ok(hCount > n * 0.3, `${key} ${g}: the hands spend time on the floor`);
        assert.ok(hWorst < 0.15, `${key} ${g}: a planted hand slides at most ${hWorst.toFixed(3)} m/s`);
      }
    }
    anim.reset();
  });

  test(`undead, ${key}: clean poses, soles on the floor, loops that join`, { skip: missing(key) }, async () => {
    const { anim } = await load(key);
    const fk = makeFK(), prev = makePose(), P = [0, 0, 0];
    for (const name of clipsOf(key)) {
      const c = anim.info(name), n = Math.round(c.duration * 60);
      // The Glean's hop and the gallop's flight leave the floor on purpose.
      const air = name === "glean" ? [c.marks.hop, c.marks.hop + sec(FOE_TIMERS.hop) + 2 / 60] : null;
      const flies = name === "lurch" && key === "gleaner";
      for (let i = 0; i <= n; i++) {
        const t = Math.min(c.duration, i / 60), pose = anim.pose(name, t);
        assert.ok(pose.hips.every(Number.isFinite), `${key} ${name} @${t.toFixed(2)}: hips`);
        for (let k = 0; k < BONES.length; k++) {
          const q = pose.q[k];
          assert.ok(q.every(Number.isFinite) && Math.abs(Math.hypot(q[0], q[1], q[2], q[3]) - 1) < 1e-6, `${key} ${name} @${t.toFixed(2)}: ${BONES[k]}`);
          if (i > 0 && !inSnap(c, t - 1 / 60, t)) {
            const d = qangle(prev.q[k], q) * DEGS;
            assert.ok(d < 30, `${key} ${name} @${t.toFixed(2)}: ${BONES[k]} turns ${d.toFixed(1)}° in a frame`);
          }
        }
        if (i > 0 && !inSnap(c, t - 1 / 60, t)) {
          const h = Math.hypot(pose.hips[0] - prev.hips[0], pose.hips[1] - prev.hips[1], pose.hips[2] - prev.hips[2]);
          assert.ok(h < 0.1, `${key} ${name} @${t.toFixed(2)}: the hips move ${(h * 100).toFixed(1)} cm in a frame`);
        }
        poseFK(anim.rig, pose, fk);
        const s0 = soleLow(anim.rig, fk, 0, P), s1 = soleLow(anim.rig, fk, 1, P);
        assert.ok(Math.min(s0, s1) > -0.004, `${key} ${name} @${t.toFixed(2)}: a sole under the floor (${Math.min(s0, s1).toFixed(3)})`);
        if (FLOOR.has(name)) {
          // Lying, rising or climbing: no joint under the floor.
          for (let k = 0; k < BONES.length; k++) assert.ok(fk.pos[k][1] > 0, `${key} ${name} @${t.toFixed(2)}: ${BONES[k]} under the floor`);
        } else if (!(air && t > air[0] && t < air[1]) && !flies) {
          assert.ok(Math.min(s0, s1) < 0.03, `${key} ${name} @${t.toFixed(2)}: both feet off the floor (${Math.min(s0, s1).toFixed(3)})`);
        }
        for (let k = 0; k < BONES.length; k++) for (let j = 0; j < 4; j++) prev.q[k][j] = pose.q[k][j];
        for (let j = 0; j < 3; j++) prev.hips[j] = pose.hips[j];
      }
      if (c.loop) {
        const a = makePose();
        const p0 = anim.pose(name, 0);
        for (let k = 0; k < BONES.length; k++) a.q[k] = p0.q[k].slice();
        const p1 = anim.pose(name, c.duration);
        for (let k = 0; k < BONES.length; k++) assert.ok(qangle(a.q[k], p1.q[k]) * DEGS < 1, `${key} ${name}: the loop joins at ${BONES[k]}`);
      }
    }
    // Lying there: the hips low.
    for (const name of ["down", "sleep"]) assert.ok(anim.pose(name, 0.5).hips[1] < 0.35, `${key} ${name}: lying`);
    for (const name of ["getUp", "wake"]) {
      const c = anim.info(name);
      assert.ok(anim.pose(name, 0).hips[1] < 0.35 && anim.pose(name, c.duration).hips[1] > 0.5, `${key} ${name}: from the floor to its feet`);
    }
    assert.ok(anim.pose("collapse", anim.info("collapse").duration).hips[1] < 0.35, `${key}: collapse ends on the floor`);
    assert.ok(anim.pose("collapse", anim.info("collapse").duration).act[A.dark] > 0.95, `${key}: collapse puts the pips out`);
  });

  test(`undead, ${key}: the telegraphs read (arms up, the Glean low and drawn back)`, { skip: missing(key) }, async () => {
    const { anim } = await load(key);
    const fk = makeFK(), L = [0, 0], R = [0, 0];
    anim.pose("idle", 0);
    const hips0 = anim.output.hips[1];
    for (const name of ATTACKS[key]) {
      const a = F[name], from = Math.max(a.armour, Math.round(a.telegraph / 2)), to = a.telegraph - 1;
      let best = 0;
      for (let f = 0; f <= to; f++) {
        poseFK(anim.rig, anim.pose(name, sec(f)), fk);
        upperArm(fk, 0, L);
        upperArm(fk, 1, R);
        let reads;
        if (name === "glean") {
          // Dropped low with the right arm drawn back.
          reads = R[1] >= 45 && anim.output.hips[1] < hips0 - 0.04;
          if (f >= from) assert.ok(reads, `${key} glean @${f}: low (${(hips0 - anim.output.hips[1]).toFixed(3)} m) with the right arm back ${R[1].toFixed(0)}°`);
        } else {
          reads = Math.max(L[0], R[0]) >= 60 || Math.min(L[0], R[0]) >= 45;
          if (f >= from) assert.ok(reads, `${key} ${name} @${f}: arms up ${L[0].toFixed(0)}° / ${R[0].toFixed(0)}°`);
        }
        best = Math.max(best, reads ? 1 : 0);
      }
      assert.ok(best, `${key} ${name}: the telegraph reads`);
    }
  });

  test(`undead, ${key}: the jaw drops on every attack, only once the head is back`, { skip: missing(key) }, async () => {
    const { anim, info } = await load(key);
    const jaw = anim.extras.find((e) => e.jawAngle !== undefined);
    assert.ok(jaw && info.jaw, `${key}: a jaw`);
    const need = info.jaw.headBackFirst, open = info.jaw.open, before = info.jaw.before;
    for (const name of [...ATTACKS[key], "drag", "groan"]) {
      const c = anim.info(name), n = Math.round(c.duration * 60);
      let peak = 0, widest = 0, opened = false, late = 0;
      for (let i = 0; i <= n; i++) {
        const pose = anim.pose(name, i / 60, 1 / 60), g = pose.act[A.gape], lift = anim.acting.lift;
        peak = Math.max(peak, g);
        widest = Math.max(widest, jaw.jawAngle);
        // The gape is asked for once the head is back (so the jaw opens then, not with a pop later)...
        if (g > 0.5 && !opened) {
          assert.ok(lift >= need * 0.6, `${key} ${name} @${i}: gape ${g.toFixed(2)} with the head back only ${lift.toFixed(1)}°`);
          opened = true;
        }
        // ...and let go of as the head comes forward (the jaw shuts then: a few frames at most).
        if (g > 0.5 && lift < need * 0.6) late++;
        // The jaw goes past `before` only with the head back.
        if (jaw.jawAngle > before + 1) assert.ok(lift > need * 0.6, `${key} ${name} @${i}: jaw ${jaw.jawAngle.toFixed(0)}° before the head is back`);
      }
      assert.ok(late <= 6, `${key} ${name}: the gape held ${late} frames after the head came forward`);
      assert.ok(peak > 0.95, `${key} ${name}: act gape reaches ${peak.toFixed(2)}`);
      assert.ok(widest > open - 4, `${key} ${name}: the jaw opens to ${widest.toFixed(0)}° of ${open}°`);
    }
    anim.reset();
  });

  test(`undead, ${key}: grabHold has the hero by the shoulders (0.55 m ahead)`, { skip: missing(key) }, async () => {
    const { anim } = await load(key);
    const fk = makeFK();
    for (const t of [0, 0.3, 0.6]) {
      poseFK(anim.rig, anim.pose("grabHold", t), fk);
      for (let s = 0; s < 2; s++) {
        const h = fk.pos[s ? B.RightHand : B.LeftHand];
        const d = Math.hypot(Math.abs(h[0]) - 0.2, h[1] - 1.3, h[2] - 0.5);
        assert.ok(d < 0.15 && Math.sign(h[0]) === (s ? -1 : 1), `${key} grabHold @${t}: hand ${s} ${d.toFixed(3)} m from his shoulder`);
      }
    }
  });
}

// ---- No allocation -------------------------------------------------------------------------------

test("undead: posing the zombie clips allocates nothing", { skip: KEYS.map(missing).find(Boolean) }, async () => {
  const anims = [];
  for (const key of KEYS) anims.push([(await load(key)).anim, clipsOf(key)]);
  const cycle = (frames, extra) => {
    for (let i = 0; i < frames; i++) {
      for (const [anim, names] of anims) {
        const name = names[i % names.length], c = anim.info(name);
        anim.pose(name, ((i * 7) / 60) % c.duration, 1 / 60);
      }
      if (extra) extra(i);
    }
  };
  cycle(3000); // warm up every path so the code is compiled
  const session = new Session();
  session.connect();
  const objects = async (frames, extra) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extra);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/chars/") ? "chars" : url.includes("undead.test") ? "test" : inside;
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
  const frames = 600;
  const clean = await objects(frames);
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  // Three poses a frame: one allocation in any of them would show ~frames times.
  assert.ok(clean.chars < frames / 4, `${clean.chars} objects over ${frames} frames`);
});
