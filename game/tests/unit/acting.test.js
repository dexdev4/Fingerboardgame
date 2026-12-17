// The acting layer (web/js/chars/acting.js) on the real cast: each controller drives the bone its
// model's info names, within the info's limits, at the moment the character bible asks for;
// props are drawn, planted and put back; glows go through the dress; a figure without the info
// fields gets no acting layer and still animates; and a frame of acting allocates nothing.
//
// The real GLB files are parsed with three.js in node (they carry no images).

import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { Session } from "node:inspector/promises";
import * as THREE from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { CAST, castEntry, figureFromModel } from "../../web/js/chars/cast.js";
import { createAnimator } from "../../web/js/chars/animator.js";
import { A, BONES, DEFAULT_REST } from "../../web/js/chars/clips.js";
import { PROFILES } from "../../web/js/chars/profiles.js";

const DIR = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web", "assets", "characters");
const have = CAST.every((c) => existsSync(join(DIR, `${c.key}.glb`)));
const skip = have ? false : "the cast's models are not baked yet";
const DEG = Math.PI / 180;

const models = new Map();
async function model(key) {
  if (!models.has(key)) {
    const buf = readFileSync(join(DIR, `${key}.glb`));
    const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
    models.set(key, { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} });
  }
  return models.get(key);
}

/** A cast member dressed and animated as the game does it: { fig, anim, acting }. */
async function actor(key, opts = {}) {
  const fig = figureFromModel(key, await model(key));
  const anim = createAnimator(fig, PROFILES[castEntry(key).profile], opts);
  return { fig, anim, acting: anim.acting };
}

/** Play a clip (from its start, once for one-shots) for `seconds` (default: its length) at 60 fps, travelling at its speed. */
function play(a, clip, seconds, each) {
  const info = a.anim.info(clip);
  a.anim.play(clip, { fade: 0, restart: true, once: !info.loop });
  const n = Math.round((seconds ?? info.duration + 0.2) * 60);
  for (let i = 0; i < n; i++) {
    a.fig.root.position.z += a.anim.speedOf(clip) / 60;
    a.anim.update(1 / 60);
    a.fig.root.updateMatrixWorld(true);
    a.fig.dress.update(1 / 60);
    if (each) each(i / 60, i);
  }
}

const extra = (a, name) => a.anim.extras.find((e) => e.name === name);
/** A hinge's angle (degrees). */
const hinge = (a, name) => extra(a, name).hinge.angle / DEG;
/** A bone's turn about its own X (degrees; for a bone turned about X only). */
const pitch = (bone) => (2 * Math.atan2(bone.quaternion.x, bone.quaternion.w)) / DEG;
const _e = new THREE.Euler();
/** A bone's pitch, yaw and roll (degrees, Y-X-Z order). */
function ypr(bone) {
  _e.setFromQuaternion(bone.quaternion, "YXZ");
  return { pitch: _e.x / DEG, yaw: _e.y / DEG, roll: _e.z / DEG };
}
const _qa = new THREE.Quaternion(), _qb = new THREE.Quaternion();
/** The angle between two bones' world rotations (degrees). */
function between(b1, b2) {
  b1.getWorldQuaternion(_qa);
  b2.getWorldQuaternion(_qb);
  return (2 * Math.acos(Math.min(1, Math.abs(_qa.dot(_qb))))) / DEG;
}
/** min/max over a run. */
const range = () => ({ min: Infinity, max: -Infinity, add(v) { if (v < this.min) this.min = v; if (v > this.max) this.max = v; } });
/** A glow channel's colour mix and gain, as the dress holds it. */
function glow(a, name) {
  const ch = a.fig.info.glow[name], u = a.fig.dress.uniforms;
  return { mix: u.uGlowA.value[ch].w, colour: u.uGlowA.value[ch], gain: u.uGlowB.value[ch].x };
}

// ---- A figure without the info fields ----------------------------------------------------------

/** The animator test's three-free figure: plain bones with a few extras and no info fields. */
function fakeFigure() {
  const v3 = (x = 0, y = 0, z = 0) => ({ x, y, z, set(a, b, c) { this.x = a; this.y = b; this.z = c; return this; } });
  const q4 = () => ({ x: 0, y: 0, z: 0, w: 1, set(a, b, c, d) { this.x = a; this.y = b; this.z = c; this.w = d; return this; } });
  const parents = {
    Spine: "Hips", Spine1: "Spine", Spine2: "Spine1", Neck: "Spine2", Head: "Neck",
    LeftShoulder: "Spine2", LeftArm: "LeftShoulder", LeftForeArm: "LeftArm", LeftHand: "LeftForeArm",
    RightShoulder: "Spine2", RightArm: "RightShoulder", RightForeArm: "RightArm", RightHand: "RightForeArm",
    LeftUpLeg: "Hips", LeftLeg: "LeftUpLeg", LeftFoot: "LeftLeg", LeftToeBase: "LeftFoot",
    RightUpLeg: "Hips", RightLeg: "RightUpLeg", RightFoot: "RightLeg", RightToeBase: "RightFoot",
    Jaw: "Head", Tail: "Hips", HatTip: "Head",
  };
  const off = { ...DEFAULT_REST, Jaw: [0, -0.02, 0.03], Tail: [0, 0.02, -0.11], HatTip: [0, 0.2, 0] };
  const bones = {}, rest = {};
  for (const name of [...BONES, "Jaw", "Tail", "HatTip"]) {
    bones[name] = { name, quaternion: q4(), position: v3(...off[name]), parent: parents[name] ? bones[parents[name]] : null };
    rest[name] = v3(...off[name]);
  }
  return { key: "fake", root: { position: v3(), quaternion: q4(), scale: v3(1, 1, 1) }, bones, rest, info: { bones: Object.keys(bones), height: 1.6 } };
}

test("acting: a figure without the info fields gets no acting layer, and its extras still spring", () => {
  const figure = fakeFigure();
  const anim = createAnimator(figure, PROFILES.hero);
  assert.equal(anim.acting, null);
  anim.play("walk", { fade: 0 });
  const hips = range(), tail = range(), jaw = range();
  for (let i = 0; i < 120; i++) {
    figure.root.position.z += anim.speedOf("walk") / 60;
    anim.update(1 / 60);
    hips.add(figure.bones.Hips.position.y);
    tail.add(figure.bones.Tail.quaternion.x);
    jaw.add(figure.bones.Jaw.quaternion.x);
  }
  assert.ok(hips.max - hips.min > 0.005, "the hips bob");
  assert.ok(tail.max - tail.min > 1e-3, "the tail swings on its spring");
  anim.play("signature", { fade: 0, once: true });
  for (let i = 0; i < 300; i++) anim.update(1 / 60);
  for (const q of anim.output.q) assert.ok(q.every(Number.isFinite));
});

// ---- Stook ----------------------------------------------------------------------------------------

test("acting/Stook: the jaw rests 4 degrees open, clacks on heel strikes and opens 70 only with the head thrown back", { skip }, async () => {
  const a = await actor("stook");
  const J = a.fig.info.jaw, jaw = a.fig.bones.Jaw;
  const idle = range();
  play(a, "idle", 6, () => idle.add(pitch(jaw)));
  assert.ok(Math.abs(idle.min - J.rest) < 0.5 && idle.max < J.rest + 1, `idle jaw ${idle.min.toFixed(1)}..${idle.max.toFixed(1)}`);
  const clacks = a.acting.events.clacks, steps = a.acting.events.steps;
  const walk = range();
  play(a, "walk", 3, () => walk.add(pitch(jaw)));
  assert.ok(a.acting.events.clacks - clacks >= a.acting.events.steps - steps - 1 && a.acting.events.steps > steps, "a clack on every footfall");
  assert.ok(walk.max > J.rest + 4 && walk.max < 40, `walk jaw up to ${walk.max.toFixed(1)}`);
  let most = 0, early = 0;
  for (const clip of ["run", "jump", "land", "hurt", "cheer", "signature"]) {
    play(a, clip, undefined, () => {
      const j = pitch(jaw);
      most = Math.max(most, j);
      assert.ok(j <= J.open + 0.5, `${clip}: jaw ${j.toFixed(1)} past ${J.open}`);
      if (j > 40 && a.acting.lift < J.headBackFirst * 0.6) early = Math.max(early, j);
    });
  }
  assert.equal(early, 0, "past 40 degrees only once the head is back");
  assert.ok(most > J.open - 2, `the strike opens it to ${most.toFixed(1)}`);
});

test("acting/Stook: coat panels open 70 in the strike and flap in the run; the hem flips on falls, at most 45", { skip }, async () => {
  const a = await actor("stook");
  const C = a.fig.info.coat;
  const per = {};
  for (const clip of ["walk", "run", "fall", "land", "signature"]) {
    const r = { CoatL: range(), CoatR: range(), CoatHem: range() };
    play(a, clip, clip === "fall" ? 1.5 : clip === "walk" || clip === "run" ? 2 : undefined, () => {
      for (const n of ["CoatL", "CoatR", "CoatHem"]) r[n].add(hinge(a, n));
    });
    per[clip] = r;
    for (const n of ["CoatL", "CoatR"]) assert.ok(r[n].max <= C[n].open + 0.01 && r[n].min >= -3.01, `${clip} ${n} ${r[n].min.toFixed(1)}..${r[n].max.toFixed(1)}`);
    assert.ok(r.CoatHem.max <= C.CoatHem.max + 0.01, `${clip} hem ${r.CoatHem.max.toFixed(1)}`);
  }
  assert.ok(per.signature.CoatL.max > 65 && per.signature.CoatR.max > 65, "both panels fly open");
  assert.ok(per.run.CoatL.max - per.run.CoatL.min >= C.CoatL.flap[0] && per.run.CoatL.max <= C.CoatL.flap[1] + 5, "they flap 5-15 in the run");
  assert.ok(per.fall.CoatHem.max > 30, `the hem flips up falling (${per.fall.CoatHem.max.toFixed(1)})`);
  assert.ok(per.walk.CoatHem.max < 15, "and lies down walking");
});

test("acting/Stook: the flame flickers with health, stretches in the run, pinches and flares 2.5x in the strike; the inner light follows", { skip }, async () => {
  const a = await actor("stook");
  const flame = a.fig.bones.Flame, F = a.fig.info.flame;
  const scale = (clip, secs, health = 1) => {
    a.acting.health = health;
    const r = range(), stretch = range(), bounce = range();
    play(a, clip, secs, (t) => {
      if (clip === "idle" && t < 1) return; // let it settle to the new health
      r.add(flame.scale.x);
      stretch.add(flame.scale.y / flame.scale.x);
      bounce.add(a.fig.dress.uniforms.uBounceColour.value.x);
    });
    return { r, stretch, bounce };
  };
  const idle = scale("idle", 3), weak = scale("idle", 3, 0.3);
  assert.ok(idle.r.max - idle.r.min > 0.05, "it flickers");
  // The bead and the light inside are (0.4 + 0.6h) of full: 0.58 at health 0.3.
  assert.ok(Math.abs(weak.r.max / idle.r.max - 0.58) < 0.06, `health scales it (${weak.r.max.toFixed(2)} vs ${idle.r.max.toFixed(2)})`);
  assert.ok(weak.bounce.max < 0.66 * idle.bounce.max, `and the light inside (${(weak.bounce.max / idle.bounce.max).toFixed(2)})`);
  // Low (h ≤ 0.25) it gutters: the flicker runs twice as deep.
  const low = scale("idle", 3, 0.2);
  assert.ok((low.r.max - low.r.min) / low.r.max > (weak.r.max - weak.r.min) / weak.r.max, "it gutters when low");
  a.acting.health = 1;
  const run = scale("run", 2);
  assert.ok(run.stretch.max > 1.3 && run.stretch.max <= F.runStretch + 0.05, `stretched ${run.stretch.max.toFixed(2)}x running`);
  const sig = scale("signature");
  assert.ok(sig.r.min < 0.35, `a blue bead (${sig.r.min.toFixed(2)})`);
  assert.ok(sig.r.max > 2.2 && sig.r.max < F.strike * 1.2, `the strike flares it to ${sig.r.max.toFixed(2)}`);
  assert.ok(sig.bounce.max > 2 * idle.bounce.max, "and the light bursts");
  // The pips gutter to coals on the post and relight one at a time after the burst.
  const coals = { L: range(), R: range() }, peak = a.anim.info("signature").marks.peak;
  let relit = null;
  play(a, "signature", undefined, (t) => {
    const l = glow(a, "pipL").mix, r = glow(a, "pipR").mix;
    coals.L.add(l);
    coals.R.add(r);
    if (relit === null && t > peak && Math.abs(l - r) > 0.3) relit = t;
  });
  assert.ok(coals.L.max > 0.9 && coals.R.max > 0.9, "both pips go to coals");
  assert.ok(relit !== null, "they relight one at a time");
});

test("acting/Stook: the hat stays still while the skull spins under it, and floats and slams in the jump", { skip }, async () => {
  const a = await actor("stook");
  const B = a.fig.bones;
  let head = 0, hat = 0;
  play(a, "hurt", undefined, () => {
    head = Math.max(head, between(B.Head, B.Spine2));
    hat = Math.max(hat, between(B.Hat, B.Spine2));
  });
  assert.ok(head > 150, `the skull spins (${head.toFixed(0)})`);
  assert.ok(hat < 45, `the hat stays (${hat.toFixed(0)})`);
  const lift = range();
  const rest = a.fig.rest.Hat.y;
  for (const clip of ["jump", "fall", "land"]) play(a, clip, clip === "fall" ? 0.5 : undefined, () => lift.add(B.Hat.position.y - rest));
  assert.ok(lift.max > 0.05 && lift.max <= a.fig.info.hat.lift + 0.005, `floats ${lift.max.toFixed(3)} m`);
  assert.ok(lift.min < -0.02 && lift.min >= -a.fig.info.hat.slamDrop - 0.005, `slams ${lift.min.toFixed(3)} m`);
});

test("acting/Stook: the right sole flaps open in the swing and never bends up", { skip }, async () => {
  const a = await actor("stook");
  const toe = a.fig.bones.RightToeBase, S = a.fig.info.rightSole;
  const r = range();
  play(a, "walk", 3, () => r.add(pitch(toe)));
  assert.ok(r.min >= S.maxDorsiflex - 0.01, `no dorsiflexion (${r.min.toFixed(2)})`);
  assert.ok(r.max > 8 && r.max <= -S.swing + 0.5, `flaps to ${r.max.toFixed(1)}`);
});

test("acting/Stook: Strike a Light plants the staff behind him, climbs it, strikes from the post, pulls it and stows it", { skip }, async () => {
  const a = await actor("stook");
  const pole = a.fig.props.pole, P = a.fig.info.pole;
  play(a, "idle", 1);
  const home = pole.parent;
  const states = [];
  const foot = new THREE.Vector3(), tip = new THREE.Vector3(), hips = new THREE.Vector3();
  let planted = 0, worstFoot = 0, worstLean = 0, behind = Infinity;
  const thunks = a.acting.events.thunks;
  play(a, "signature", undefined, () => {
    const s = a.acting.staff.state;
    if (states[states.length - 1] !== s) states.push(s);
    if (s === 2) {
      planted++;
      foot.set(...P.foot).applyMatrix4(pole.matrixWorld);
      tip.set(...P.tip).applyMatrix4(pole.matrixWorld);
      hips.setFromMatrixPosition(a.fig.bones.Hips.matrixWorld);
      worstFoot = Math.max(worstFoot, Math.abs(foot.y + P.bo.plantDepth));
      worstLean = Math.max(worstLean, Math.acos((tip.y - foot.y) / tip.distanceTo(foot)) / DEG);
      behind = Math.min(behind, hips.z - foot.z); // he faces +Z
    }
  });
  assert.deepEqual(states, [0, 1, 2, 1, 0], `drawn, planted, pulled and stowed (${states.join(" ")})`);
  assert.ok(planted > 120, `planted through the climb, the post and the strike (${planted} frames)`);
  assert.ok(worstFoot < 0.02, `its foot sunk plantDepth in the ground (${worstFoot.toFixed(3)})`);
  assert.ok(worstLean <= 3, `plumb (${worstLean.toFixed(1)} deg)`);
  assert.ok(behind > 0.05, `behind him (${behind.toFixed(2)} m)`);
  assert.equal(a.acting.events.thunks, thunks + 1, "one thunk into the ground");
  assert.equal(pole.parent, home, "back on its socket");
});

// ---- Pomp -----------------------------------------------------------------------------------------

test("acting/Pomp: he blinks, the thirst turns pupils and gem red and swells the pupils to 2.5", { skip }, async () => {
  const a = await actor("pomp");
  const B = a.fig.bones, T = a.fig.info.thirst;
  let blinks = 0, shut = false;
  const pupils = range(), mix = range();
  play(a, "idle", 14, () => {
    const lid = ypr(B.LidBrow_L).pitch;
    if (!shut && lid > 30) blinks++;
    shut = lid > 30;
    pupils.add(B.Pupil_L.scale.x);
    mix.add(glow(a, "pupils").colour.x);
  });
  assert.ok(blinks >= 1, `${blinks} blinks in 14 s`);
  assert.ok(pupils.max < 1.05 && mix.max < 0.1, `no thirst at rest (${pupils.max.toFixed(2)}, red ${mix.max.toFixed(2)})`);
  const sig = { pupils: range(), pupilMix: range(), gem: range() };
  play(a, "signature", undefined, () => {
    sig.pupils.add(B.Pupil_L.scale.x);
    sig.pupils.add(B.Pupil_R.scale.x);
    sig.pupilMix.add(glow(a, "pupils").colour.x);
    sig.gem.add(glow(a, "gem").colour.x);
  });
  assert.ok(sig.pupils.max > 2.3 && sig.pupils.max <= T.pupils.scale[1] + 1e-6, `pupils ${sig.pupils.max.toFixed(2)}`);
  assert.ok(sig.pupilMix.max > 0.6 && sig.gem.max > 0.6, `pupils and gem go red (${sig.pupilMix.max.toFixed(2)}, ${sig.gem.max.toFixed(2)})`);
});

test("acting/Pomp: the belly sloshes and sucks in, the collar claps in the hurt and stands 1.4 tall at Full Height", { skip }, async () => {
  const a = await actor("pomp");
  const B = a.fig.bones, I = a.fig.info;
  const belly = range(), bellyMove = range();
  play(a, "walk", 3, () => bellyMove.add(B.Belly.position.z));
  assert.ok(bellyMove.max - bellyMove.min > 0.002, "it sloshes");
  const collar = range();
  play(a, "hurt", undefined, () => {
    collar.add(hinge(a, "Collar"));
    belly.add(B.Belly.scale.y);
  });
  assert.ok(collar.max > I.collar.Collar.clap - 3 && collar.max <= I.collar.Collar.clap + 0.01, `the collar claps ${collar.max.toFixed(1)}`);
  assert.ok(belly.min < 0.95 && belly.min >= I.belly.hurtScaleY - 0.01, `the belly squashes to ${belly.min.toFixed(2)}`);
  const tall = range(), suck = range();
  play(a, "signature", undefined, () => {
    tall.add(B.Collar.scale.y);
    suck.add(B.Belly.scale.x);
  });
  assert.ok(tall.max > 1.3 && tall.max <= I.collar.Collar.fullHeightScaleY + 0.02, `the collar stands ${tall.max.toFixed(2)}`);
  assert.ok(suck.min < 0.8 && suck.min >= I.belly.scale[0] - 0.01, `the belly sucks in to ${suck.min.toFixed(2)}`);
});

test("acting/Pomp: the jaw stays shut past speech until the head is up and back; the scroll flicks", { skip }, async () => {
  const a = await actor("pomp");
  const J = a.fig.info.jaw, jaw = a.fig.bones.Jaw;
  let most = 0, early = 0, flick = 0;
  for (const clip of ["idle", "walk", "hurt", "cheer", "land", "signature"]) {
    play(a, clip, clip === "idle" ? 10 : undefined, () => {
      const j = pitch(jaw);
      most = Math.max(most, j);
      if (j > J.speech[1] + 0.5 && (a.acting.lift < J.headBackFirst * 0.6 || a.anim.output.headUp < J.headUpFirst * 0.6)) early = Math.max(early, j);
      if (clip === "idle") flick = Math.max(flick, hinge(a, "CollarScroll"));
    });
  }
  assert.equal(early, 0, "past speech only with the head up and back");
  assert.ok(most > J.open - 2, `the lunge opens it to ${most.toFixed(1)}`);
  assert.ok(flick > 40, `the wilted scroll flicks up (${flick.toFixed(0)})`);
});

test("acting/Pomp: the ladle stays off his face in profile: under his chin line, never across his mouth or at his lips", { skip }, async () => {
  const a = await actor("pomp");
  const hand = a.fig.bones.RightHand, head = a.fig.bones.Head, H = a.fig.head, ladle = a.fig.props.ladle;
  assert.ok(H && H.min[1] < 0 && H.max[1] > 0.2 && H.front[2] > 0.15, "the head is measured from the model");
  const p = new THREE.Vector3(), bowl = new THREE.Vector3(), fist = new THREE.Vector3(), c = new THREE.Vector3(), eye = new THREE.Vector3();
  // The bowl's middle in the prop's frame (y up the shaft from the grip) and its radius.
  const BOWL = [0, 0.4, 0.018], R = 0.055;
  for (const clip of ["idle", "walk", "run", "sneak", "jump", "fall", "land", "hurt", "cheer", "signature"]) {
    const carry = ["idle", "walk", "run"].includes(clip);
    let face = Infinity, chin = Infinity, eyes = Infinity, back = Infinity, inward = Infinity, ahead = Infinity;
    play(a, clip, carry ? 3 : undefined, () => {
      ladle.localToWorld(bowl.set(BOWL[0], BOWL[1], BOWL[2]));
      ladle.localToWorld(fist.set(0, 0, 0));
      // His face in profile (y, z: the side view the game is played in), as posed: the head's
      // box from the chin to the crown and from the head joint forward to the snout.
      let y0 = Infinity, y1 = -Infinity, z0 = Infinity, z1 = -Infinity;
      for (const y of [H.min[1], H.max[1]]) for (const z of [0, H.max[2]]) {
        c.set(0, y, z).applyMatrix4(head.matrixWorld);
        y0 = Math.min(y0, c.y); y1 = Math.max(y1, c.y); z0 = Math.min(z0, c.z); z1 = Math.max(z1, c.z);
      }
      // The shaft beyond the fist (the fist itself may come up beside his face) and the bowl
      // stay outside it: nothing across his mouth, no bowl at his lips.
      for (let s = 10; s <= 40; s++) {
        p.lerpVectors(fist, bowl, s / 40);
        const r = s > 32 ? R : 0.01, dy = Math.max(y0 - p.y, p.y - y1), dz = Math.max(z0 - p.z, p.z - z1);
        face = Math.min(face, (dy > 0 && dz > 0 ? Math.hypot(dy, dz) : Math.max(dy, dz)) - r);
      }
      // The bowl's top stays under his chin (the head's lowest point as posed), so it never
      // rises to his mouth or eyes either.
      for (const v of [H.low, H.front]) chin = Math.min(chin, c.set(v[0], v[1], v[2]).applyMatrix4(head.matrixWorld).y - (bowl.y + R));
      eye.setFromMatrixPosition(a.fig.bones.Pupil_R.matrixWorld);
      eyes = Math.min(eyes, eye.y - (bowl.y + R));
      if (!carry) return;
      p.subVectors(bowl, fist);
      back = Math.min(back, p.z); // he faces +Z: forward is +
      inward = Math.min(inward, -p.x); // the right hand is at -X: out is +
      ahead = Math.min(ahead, bowl.z - z1);
    });
    assert.ok(face > 0, `${clip}: the shaft and bowl ${(face * 100).toFixed(1)} cm clear of his head in profile`);
    assert.ok(chin > 0.015, `${clip}: the bowl's top ${(chin * 100).toFixed(1)} cm under his chin`);
    assert.ok(eyes > 0.15, `${clip}: and ${(eyes * 100).toFixed(1)} cm under his eye`);
    if (!carry) continue;
    // At the shelf it is carried forward and out, the bowl well ahead of his snout.
    assert.ok(back > 0 && inward > 0, `${clip}: it points forward and out, never back across him`);
    assert.ok(ahead > 0.12, `${clip}: the bowl ${ahead.toFixed(3)} m ahead of his snout`);
  }
});

test("acting/Pomp: in the glide the cape opens on its lining, the train streams and curls up again when he stops", { skip }, async () => {
  const a = await actor("pomp");
  const B = a.fig.bones;
  const out = range(), curl = range();
  const qr = new THREE.Quaternion();
  play(a, "run", 2, () => {
    out.add((2 * Math.acos(Math.min(1, Math.abs(B.CapeL.quaternion.w)))) / DEG);
    curl.add(hinge(a, "TrainCurl"));
  });
  assert.ok(out.max > 40 && out.max < 75, `the cape opens ${out.max.toFixed(0)}`);
  assert.ok(curl.max < 0, "the curl lays out behind");
  const still = range();
  play(a, "idle", 3, () => still.add(hinge(a, "TrainCurl")));
  assert.ok(still.max > 20, "and rolls up again standing");
  // The train's tip never goes under the ground.
  const tip = new THREE.Vector3();
  for (const clip of ["walk", "run", "hurt", "cheer"]) {
    play(a, clip, 2, () => {
      B.Train.getWorldQuaternion(qr);
      tip.set(0, 0, -0.35).applyQuaternion(qr).add(new THREE.Vector3().setFromMatrixPosition(B.Train.matrixWorld));
      assert.ok(tip.y > -0.02, `${clip}: the train's tip at ${tip.y.toFixed(3)}`);
    });
  }
});

// ---- Woolgather -----------------------------------------------------------------------------------

test("acting/Woolgather: Old Agnes swings off the belly on every step and clonks back, and a mitt hushes her", { skip }, async () => {
  const a = await actor("woolgather");
  const Bb = a.fig.info.bell;
  const trace = [], steps = [];
  let n = a.acting.events.steps;
  const clonks = a.acting.events.clonks;
  play(a, "walk", 5, (t) => {
    const ang = hinge(a, "Bell");
    trace.push(ang);
    assert.ok(ang >= -Bb.forward - 0.01 && ang <= 0.5, `bell at ${ang.toFixed(1)}`);
    if (a.acting.events.steps !== n) steps.push(trace.length - 1);
    n = a.acting.events.steps;
  });
  assert.ok(steps.length >= 4, `${steps.length} steps`);
  for (const s of steps) {
    const after = trace.slice(s, s + 24);
    assert.ok(Math.min(...after) < -8, `a step at frame ${s} swings her ${Math.min(...after).toFixed(1)} deg`);
  }
  assert.ok(a.acting.events.clonks - clonks >= steps.length - 1, "she clonks back onto the belly");
  // Idle, the clasped mitts keep her quiet.
  const quiet = range();
  play(a, "idle", 4, (t) => t > 1.5 && quiet.add(hinge(a, "Bell")));
  assert.ok(quiet.min > -2, `hushed (${quiet.min.toFixed(1)})`);
});

test("acting/Woolgather: in the Lull the right mitt closes over Old Agnes and stays on her through the rise", { skip }, async () => {
  const a = await actor("woolgather");
  const an = a.fig.info.anchors.agnes, bell = extra(a, an.bone).bone;
  // The mitt's middle: the middle of the mesh the right hand carries.
  const mitt = [];
  for (const m of a.fig.meshes) {
    if (!m.isSkinnedMesh) continue;
    const si = m.geometry.attributes.skinIndex, sw = m.geometry.attributes.skinWeight, hand = m.skeleton.bones.indexOf(a.fig.bones.RightHand);
    for (let i = 0; i < si.count; i += 3) {
      let best = 0, bw = -1;
      for (let k = 0; k < 4; k++) if (sw.getComponent(i, k) > bw) { bw = sw.getComponent(i, k); best = si.getComponent(i, k); }
      if (best === hand) mitt.push([m, i]);
    }
  }
  assert.ok(mitt.length > 50, "the mitt's mesh");
  const v = new THREE.Vector3(), mc = new THREE.Vector3(), lip = new THREE.Vector3(), d = new THREE.Vector3();
  const up = new THREE.Vector3(), ahead = new THREE.Vector3(), q = new THREE.Quaternion();
  const D = a.anim.info("signature").duration;
  const far = range(), above = range(), front = range();
  play(a, "signature", undefined, (t) => {
    const u = t / D;
    if (u < 0.12 || u > 0.45) return; // the gather is held from 0.08 to 0.46: the hitch, hush and rise
    mc.set(0, 0, 0);
    for (const [m, i] of mitt) mc.add(m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld));
    mc.divideScalar(mitt.length);
    bell.localToWorld(lip.set(an.position[0], an.position[1], an.position[2]));
    a.fig.bones.Spine2.getWorldQuaternion(q);
    up.set(0, 1, 0).applyQuaternion(q);
    ahead.set(0, 0, 1).applyQuaternion(q);
    d.subVectors(mc, lip);
    far.add(d.length());
    above.add(d.dot(up));
    front.add(d.dot(ahead));
  });
  // Her lip to her crown is about 15 cm: the mitt's middle sits over her, in front of her, and
  // never rides up to his throat as the spine unrolls.
  assert.ok(far.max < 0.11, `the mitt's middle ${far.min.toFixed(3)}..${far.max.toFixed(3)} m from her lip`);
  assert.ok(above.max < 0.1 && above.min > -0.03, `the mitt ${above.min.toFixed(3)}..${above.max.toFixed(3)} m up the chest from her lip`);
  assert.ok(front.min > 0.03, `the mitt ${front.min.toFixed(3)} m in front of her`);
});

test("acting/Woolgather: the skirt swings with the stride and is hitched in the run, the hood's curl bobs and never lifts", { skip }, async () => {
  const a = await actor("woolgather");
  const bob = a.fig.info.skirt.HoodPoint.bob;
  const per = {};
  for (const clip of ["walk", "run", "jump", "land", "hurt", "signature"]) {
    const r = { skirt: range(), front: range(), hood: range() };
    play(a, clip, clip === "walk" || clip === "run" ? 3 : undefined, () => {
      r.skirt.add((2 * Math.acos(Math.min(1, Math.abs(a.fig.bones.Skirt.quaternion.w)))) / DEG);
      r.front.add(hinge(a, "SkirtFront"));
      r.hood.add(hinge(a, "HoodPoint"));
    });
    per[clip] = r;
    assert.ok(Math.max(Math.abs(r.hood.min), Math.abs(r.hood.max)) <= bob + 0.01, `${clip}: hood curl ${r.hood.min.toFixed(1)}..${r.hood.max.toFixed(1)}`);
    assert.ok(r.front.min >= -85.01 && r.front.max <= 15.01, `${clip}: skirt front ${r.front.min.toFixed(1)}..${r.front.max.toFixed(1)}`);
  }
  assert.ok(per.walk.skirt.max > 4, `the skirt swings ${per.walk.skirt.max.toFixed(1)} walking`);
  assert.ok(per.walk.hood.max - per.walk.hood.min > 2, "the curl bobs");
  assert.ok(per.run.front.min < -60, `hitched up in the run (${per.run.front.min.toFixed(0)})`);
  assert.ok(per.signature.front.min < -60, "and gathered in the Lull");
});

test("acting/Woolgather: ears pin, the tail tucks, the brow worries and drops to slits, the eyes and halo follow his mood", { skip }, async () => {
  const a = await actor("woolgather");
  const B = a.fig.bones, I = a.fig.info;
  const brow = range();
  play(a, "idle", 10, () => brow.add(ypr(B.Brow).pitch));
  assert.ok(brow.max > I.brow.shut - 1 && brow.max <= I.brow.shut + 0.01, `he blinks (${brow.max.toFixed(1)})`);
  const halo0 = glow(a, "halo").gain;
  const lum = () => {
    const c = glow(a, "eyes").colour;
    return c.x + c.y + c.z;
  };
  const calm = lum();
  const ear = range(), tail = range(), hurtBrow = range(), eyes = range();
  play(a, "hurt", undefined, () => {
    ear.add(ypr(B.EarR).pitch);
    tail.add(ypr(B.Tail).pitch);
    hurtBrow.add(ypr(B.Brow).pitch);
    eyes.add(lum());
  });
  assert.ok(ear.min < -40, `ears pinned (${ear.min.toFixed(0)})`);
  assert.ok(tail.min < -30, `tail tucked (${tail.min.toFixed(0)})`);
  assert.ok(hurtBrow.min < -5 && hurtBrow.min >= I.brow.pitch[0] - 0.01, `brow worried (${hurtBrow.min.toFixed(1)})`);
  assert.ok(eyes.min < 0.85 * calm, `the eyes dim to the ashamed colour (${eyes.min.toFixed(2)} of ${calm.toFixed(2)})`);
  const slits = range(), halo = range();
  play(a, "signature", undefined, () => {
    slits.add(ypr(B.Brow).pitch);
    halo.add(glow(a, "halo").gain);
  });
  assert.ok(slits.max >= I.brow.slits[0] - 1, `slits in the Lull (${slits.max.toFixed(1)})`);
  assert.ok(halo0 < 0.05 && halo.max > 0.8, `the halo shows (${halo0.toFixed(2)} → ${halo.max.toFixed(2)})`);
  // EarL copies EarR (mirrored) late (0.15 s) and smaller (0.8): its turn matches EarR's from 9 frames back.
  const turn = (b) => (2 * Math.acos(Math.min(1, Math.abs(b.quaternion.w)))) / DEG;
  const hist = [];
  play(a, "idle", 8, () => hist.push([turn(B.EarR), turn(B.EarL)]));
  let late = 0, now = 0, moved = 0;
  for (let i = 60; i < hist.length; i++) {
    late += Math.abs(hist[i][1] - 0.8 * hist[i - 9][0]);
    now += Math.abs(hist[i][1] - 0.8 * hist[i][0]);
    moved = Math.max(moved, Math.abs(hist[i][0]));
  }
  assert.ok(moved > 5, `the right ear flicks (${moved.toFixed(1)})`);
  assert.ok(late < 0.5 * now, `the left ear follows late (${(late / now).toFixed(2)})`);
});

test("acting/Woolgather: the shadow's head leads the real one and turns to what it is told to look at", { skip }, async () => {
  const a = await actor("woolgather");
  const sh = a.fig.bones.ShadowHead;
  // The lead: while the idle glances about, the shadow's head is where the head will be a
  // moment later (info.shadowHead.lead s, less the smoothing of the turning speed), not behind it.
  const head = [], shadow = [];
  play(a, "idle", 12, () => {
    head.push(ypr(a.fig.bones.Head).yaw);
    shadow.push(ypr(sh).yaw);
  });
  const misfit = (lag) => {
    let e = 0, n = 0;
    for (let i = 60; i < head.length - 40; i++, n++) e += Math.abs(shadow[i] - head[i + lag]);
    return e / n;
  };
  let best = 0;
  for (let lag = -30; lag <= 30; lag++) if (misfit(lag) < misfit(best)) best = lag;
  const lead = a.fig.info.shadowHead.lead;
  assert.ok(best >= 0.3 * lead * 60 && best <= 1.2 * lead * 60, `leads by ${(best / 60).toFixed(2)} s (info: ${lead} s)`);
  assert.ok(misfit(best) < 0.75 * misfit(0), `closer to the head ahead (${misfit(best).toFixed(2)}) than to the head now (${misfit(0).toFixed(2)})`);
  play(a, "idle", 2);
  const before = ypr(sh).yaw;
  a.acting.lookAt({ x: a.fig.root.position.x + 3, y: 2, z: a.fig.root.position.z });
  const turned = range();
  play(a, "idle", 2, () => turned.add(ypr(sh).yaw));
  assert.ok(Math.abs(turned.max - before) > 20 || Math.abs(turned.min - before) > 20, `turns ${turned.min.toFixed(0)}..${turned.max.toFixed(0)} from ${before.toFixed(0)}`);
  assert.ok(Math.max(Math.abs(turned.min), Math.abs(turned.max)) <= 75, "within reach");
  a.acting.lookAt(null);
});

test("acting: placed somewhere else (anim.reset), the tether hangs still, the hat sits on the skull and lookAt is forgotten", { skip }, async () => {
  // What Actor.place does: move and turn the root at once, play the idle without a fade, reset.
  const place = (a, dx, yaw) => {
    a.fig.root.position.x += dx;
    a.fig.root.rotation.y = yaw;
    a.fig.root.updateMatrixWorld(true);
    a.anim.play("idle", { fade: 0 });
    a.anim.reset();
  };
  const s = await actor("stook");
  const tether = s.fig.props.tether, rest = new THREE.Quaternion();
  play(s, "idle", 4);
  rest.copy(tether.quaternion);
  for (const [dx, yaw] of [[0.35, 0], [1.5, 0], [0, Math.PI / 2], [0.6, 0]]) {
    place(s, dx, yaw);
    const swing = range(), hat = range();
    play(s, "idle", 1.5, () => {
      swing.add((2 * Math.acos(Math.min(1, Math.abs(tether.quaternion.dot(rest))))) / DEG);
      hat.add(between(s.fig.bones.Hat, s.fig.bones.Head));
    });
    assert.ok(swing.max < 12, `placed ${dx} m / ${(yaw / DEG).toFixed(0)} deg: the tether swings at most ${swing.max.toFixed(1)} deg`);
    assert.ok(hat.max < 8, `placed ${dx} m / ${(yaw / DEG).toFixed(0)} deg: the hat stays on the skull (${hat.max.toFixed(1)} deg off)`);
  }
  const w = await actor("woolgather");
  w.acting.lookAt({ x: w.fig.root.position.x + 3, y: 2, z: w.fig.root.position.z });
  play(w, "idle", 2);
  assert.ok(between(w.fig.bones.ShadowHead, w.fig.bones.Head) > 20, "looking at the point");
  place(w, 1, 0);
  play(w, "idle", 3);
  assert.ok(between(w.fig.bones.ShadowHead, w.fig.bones.Head) < 12, `after reset the shadow's head is back with the head (${between(w.fig.bones.ShadowHead, w.fig.bones.Head).toFixed(1)} deg)`);
});

// ---- Every figure ---------------------------------------------------------------------------------

// ---- Stook's bo staff --------------------------------------------------------------------------

const _m = new THREE.Matrix4(), _v = new THREE.Vector3(), _f = new THREE.Vector3(), _t = new THREE.Vector3();
/** Each fist's grip point off the staff's shaft (m: [left, right]), and along it within its length. */
function onShaft(a) {
  const pole = a.fig.props.pole, P = a.fig.info.pole, h = a.fig.info.sockets.held.position;
  _m.copy(pole.matrixWorld).invert();
  const out = [0, 0];
  for (const side of [0, 1]) {
    _v.set(side ? h[0] : -h[0], h[1], h[2]).applyMatrix4(a.fig.bones[side ? "RightHand" : "LeftHand"].matrixWorld).applyMatrix4(_m);
    const y = Math.min(Math.max(_v.y, P.foot[1]), P.tip[1]);
    out[side] = Math.hypot(_v.x, _v.y - y, _v.z);
  }
  return out;
}
/** The staff's ends in the world: { foot, tip, low }. */
function ends(a) {
  const pole = a.fig.props.pole, P = a.fig.info.pole;
  _f.set(...P.foot).applyMatrix4(pole.matrixWorld);
  _t.set(...P.tip).applyMatrix4(pole.matrixWorld);
  return { foot: _f, tip: _t, low: Math.min(_f.y, _t.y) };
}

test("acting/Stook: both fists hold the staff in the guard, the jab, the sweep, the crook and carried over a walk", { skip }, async () => {
  const a = await actor("stook");
  play(a, "guard", 0.5);
  for (const clip of ["guard", "jab", "sweep", "crook"]) {
    let worst = 0;
    play(a, clip, clip === "guard" ? 2.4 : undefined, () => {
      if (a.acting.staff.state !== 1) return;
      worst = Math.max(worst, ...onShaft(a));
    });
    assert.equal(a.acting.staff.state, 1, `${clip}: in his hands`);
    assert.ok(worst < 0.02, `${clip}: both fists on the shaft (${worst.toFixed(3)} m)`);
  }
  play(a, "idle", 0.5);
  a.anim.play("walk", { fade: 0 });
  a.anim.carry("staff", 1, 1000);
  let worst = 0, skull = Infinity;
  const head = new THREE.Vector3(), ab = new THREE.Vector3(), p = new THREE.Vector3();
  play(a, "walk", 3, (t) => {
    if (t < 0.5) return;
    worst = Math.max(worst, ...onShaft(a));
    const { foot, tip } = ends(a);
    a.fig.bones.Head.getWorldPosition(head);
    ab.copy(tip).sub(foot);
    const u = Math.min(1, Math.max(0, p.copy(head).sub(foot).dot(ab) / ab.lengthSq()));
    skull = Math.min(skull, p.copy(foot).addScaledVector(ab, u).distanceTo(head));
  });
  a.anim.carry(null);
  assert.ok(worst < 0.02, `carried over the walk, both fists on it (${worst.toFixed(3)} m)`);
  assert.ok(skull > 0.15, `clear of his skull (${skull.toFixed(2)} m)`);
});

test("acting/Stook: a draw-strike out of a run, a walk or a landing has the staff in his fists by its catch and through the jab", { skip }, async () => {
  // The run's right hand is on the hat and comes off it by his side (the via fade, 0.7 s), so it
  // misses the sling: the staff must still come to the fist, never jab empty-handed.
  const step = (a, n, each) => {
    for (let i = 0; i < n; i++) {
      a.anim.update(1 / 60);
      a.fig.root.updateMatrixWorld(true);
      a.fig.dress.update(1 / 60);
      if (each) each(i);
    }
  };
  for (const lead of ["run", "walk", "land"]) {
    const a = await actor("stook");
    play(a, "idle", 0.5);
    if (lead === "land") play(a, "fall", 0.3);
    a.anim.play(lead, { fade: 0.2, once: lead === "land" });
    step(a, lead === "land" ? 4 : 60);
    assert.equal(a.acting.staff.state, 0, `${lead}: slung before the press`);
    // As the play screen does it (heroPresentation: fade 0.12, then the jab at 0.05).
    a.anim.play("drawStrike", { fade: 0.12, once: true, restart: true });
    let took = -1;
    step(a, 27, (i) => {
      if (took < 0 && a.acting.staff.state === 1) took = i;
    });
    assert.ok(took >= 0 && took <= 24, `${lead}: in his hand by the catch (frame ${took})`);
    a.anim.play("jab", { fade: 0.05, armFade: 0.05, once: true, restart: true });
    let off = Infinity;
    step(a, 12, (i) => {
      if (i >= 8) off = Math.min(off, onShaft(a)[1]);
    });
    assert.equal(a.acting.staff.state, 1, `${lead}: still in his hand in the jab`);
    assert.ok(off < 0.03, `${lead}: the right fist on the shaft at the jab's hit (${off.toFixed(3)} m)`);
  }
});

test("acting/Stook: the staff latches between the sling and the ground without the hand; planting it is a thunk, attacks swish", { skip }, async () => {
  const a = await actor("stook");
  play(a, "idle", 0.5);
  assert.equal(a.acting.staff.state, 0, "slung");
  const thunks = a.acting.events.thunks, seen = new Set();
  a.acting.post = [0, 0, -0.15];
  play(a, "posted", 1, () => seen.add(a.acting.staff.state));
  assert.deepEqual([...seen], [2], "slung to planted at once");
  assert.equal(a.acting.events.thunks, thunks + 1, "a thunk");
  a.acting.post = null;
  seen.clear();
  play(a, "idle", 1, () => seen.add(a.acting.staff.state));
  assert.ok(!seen.has(1), `planted to slung never through the hand (${[...seen].join(" ")})`);
  assert.equal(a.acting.staff.state, 0, "slung again");
  const swishes = a.acting.events.swishes;
  play(a, "jab");
  assert.equal(a.acting.events.swishes, swishes + 1, "the jab's active mark swishes");
});

test("acting/Stook: planted, the staff's foot stays put while he rises, turns and walks away; dropped it lies flat", { skip }, async () => {
  const a = await actor("stook");
  const P = a.fig.info.pole;
  play(a, "idle", 0.5);
  // The sim's post (world), told to the acting layer in root space each frame.
  const post = new THREE.Vector3(0, 0, -0.15), inv = new THREE.Matrix4(), local = new THREE.Vector3();
  const tell = () => {
    a.fig.root.updateMatrixWorld(true);
    local.copy(post).applyMatrix4(inv.copy(a.fig.root.matrixWorld).invert());
    a.acting.post = [local.x, local.y, local.z];
  };
  let thunked = false;
  play(a, "plant", undefined, () => {
    if (!thunked && a.anim.output.act[A.draw] >= 1.99) thunked = true;
    if (thunked) tell();
  });
  assert.equal(a.acting.staff.state, 2, "planted");
  const at = ends(a).foot.clone(), drift = range();
  a.anim.play("posted", { fade: 0.2 });
  for (let i = 0; i < 120; i++) {
    const u = i / 119;
    a.fig.root.position.y = 0.17 * u;
    a.fig.root.rotation.y = 0.6 * u;
    a.fig.root.position.z = 0.4 * u;
    tell();
    a.anim.update(1 / 60);
    a.fig.root.updateMatrixWorld(true);
    a.fig.dress.update(1 / 60);
    drift.add(ends(a).foot.distanceTo(at));
  }
  assert.ok(drift.max < 0.01, `its foot fixed in the world (${drift.max.toFixed(4)} m)`);
  const { foot, tip } = ends(a);
  assert.ok(Math.acos(Math.min(1, (tip.y - foot.y) / tip.distanceTo(foot))) / DEG < 2, "plumb");
  // Dropped (the heap): flat on the ground at the post.
  a.fig.root.position.set(0, 0, 0);
  a.fig.root.rotation.y = 0;
  a.acting.postLie = 1;
  play(a, "heap", undefined, tell);
  const e = ends(a), r = P.bo.radius;
  assert.ok(Math.abs(e.foot.y - e.tip.y) < 0.01, `flat (${(e.foot.y - e.tip.y).toFixed(3)} m)`);
  // Its widest side (the bands) on the ground, the shaft a little above it.
  const box = new THREE.Box3(), part = new THREE.Box3();
  for (const c of a.fig.props.pole.children) if (!c.userData?.prop && c.geometry) box.union(part.setFromObject(c, true));
  assert.ok(Math.abs(box.min.y) < 0.01, `on the ground (its lowest point at ${box.min.y.toFixed(3)} m)`);
  assert.ok(e.low >= r - 0.005 && e.low < r + 0.03, `the shaft just above it (${e.low.toFixed(3)} m)`);
  const mid = (e.foot.x + e.tip.x) / 2;
  assert.ok(Math.abs(e.foot.x - post.x) < 0.01 && Math.abs(e.foot.z - post.z) < 0.01, `its foot at the post (${e.foot.x.toFixed(3)}, ${e.foot.z.toFixed(3)}; mid x ${mid.toFixed(2)})`);
  a.acting.postLie = 0;
  a.acting.post = null;
});

test("acting/Stook: the slung staff stays off the ground in every clip, 2 cm up as he lies knocked down", { skip }, async () => {
  const a = await actor("stook");
  for (const clip of a.anim.clips) {
    if (/^(signature|plant|plantDrawn|climb|hook|posted|drop|dropDrawn|dropPost|pull|leap|postStrike|heap|relight|lightLamp|draw|drawStrike|stow|guard|jab|sweep|crook|pin|parry|parried)$/.test(clip)) continue;
    play(a, "idle", 0.3);
    let low = Infinity;
    play(a, clip, a.anim.info(clip).loop ? 2 : undefined, () => {
      if (a.acting.staff.state === 0) low = Math.min(low, ends(a).low);
    });
    assert.ok(low >= (clip === "knocked" ? 0.02 : 0), `${clip}: ${low.toFixed(3)} m`);
  }
});

test("acting/Unburied: the pips follow how aware it is, and fall dim when blinded", { skip }, async () => {
  const key = "laidout";
  const buf = readFileSync(join(DIR, `${key}.glb`));
  const gltf = await new GLTFLoader().parseAsync(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength), "");
  const fig = figureFromModel(key, { gltf, info: gltf.parser.json.extras?.hollowHarvest || {} });
  const anim = createAnimator(fig, PROFILES[key]);
  const z = { fig, anim, acting: anim.acting }, E = fig.info.alertEyes;
  const at = (alert) => {
    z.acting.alert = alert;
    play(z, "idle", 0.3);
    const g = glow(z, "pipL");
    return { gain: g.gain, colour: g.colour.clone() };
  };
  const calm = at(0), hunt = at(1);
  assert.ok(Math.abs(calm.gain - E.gains[0]) < 0.02 && Math.abs(hunt.gain - E.gains[E.gains.length - 1]) < 0.02, `gains ${calm.gain.toFixed(2)} → ${hunt.gain.toFixed(2)}`);
  assert.ok(hunt.colour.z > calm.colour.z, "brighter violet hunting");
  const mid = at(1 / 3);
  assert.ok(mid.gain > calm.gain && mid.gain < hunt.gain, "suspicious between");
});

test("acting/Stook: a frame of the staff (drawn, struck, planted, on the post) allocates nothing", { skip }, async () => {
  const a = await actor("stook");
  const order = ["guard", "jab", "sweep", "crook", "parry", "dodge", "posted", "idle", "draw", "stow", "walk"];
  let k = 0;
  const cycle = (frames, extraFn) => {
    for (let i = 0; i < frames; i++) {
      if (i % 60 === 0) {
        const clip = order[k++ % order.length];
        a.acting.post = clip === "posted" ? [0, 0, -0.15] : null;
        a.anim.play(clip, { fade: 0.15 });
        a.anim.carry(clip === "walk" ? "staff" : null);
      }
      a.anim.update(1 / 60);
      a.fig.root.updateMatrixWorld(true);
      a.fig.dress.update(1 / 60);
      if (extraFn) extraFn(i);
    }
  };
  cycle(4000); // past the JIT's warm-up (as the test of every character below)
  const session = new Session();
  session.connect();
  const objects = async (frames, extraFn) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extraFn);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/chars/") ? "chars" : url.includes("acting.test") ? "test" : inside;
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
  const frames = 660;
  const clean = await objects(frames);
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  // (the JIT still settles an allocation now and then; one a frame would be ~frames)
  assert.ok(clean.chars < frames / 4, `${clean.chars} objects over ${frames} frames`);
});

test("acting: on twos the controllers still reach their marks", { skip }, async () => {
  const s = await actor("stook", { twos: true });
  let jaw = 0, coat = 0;
  play(s, "signature", undefined, () => {
    jaw = Math.max(jaw, pitch(s.fig.bones.Jaw));
    coat = Math.max(coat, hinge(s, "CoatL"));
  });
  assert.ok(jaw > 65 && coat > 60, `jaw ${jaw.toFixed(0)}, coat ${coat.toFixed(0)}`);
  const w = await actor("woolgather", { twos: true });
  const bell = range();
  play(w, "walk", 4, () => bell.add(hinge(w, "Bell")));
  assert.ok(bell.min < -8, "the bell swings");
  for (const e of [...s.anim.extras, ...w.anim.extras]) assert.ok([e.bone.quaternion.x, e.bone.quaternion.w].every(Number.isFinite), e.name);
});

test("acting: a frame of acting (all three characters, every clip) allocates nothing", { skip }, async () => {
  const cast = [await actor("stook"), await actor("pomp"), await actor("woolgather")];
  const order = ["walk", "run", "hurt", "jump", "fall", "land", "cheer", "signature", "idle"];
  const at = { k: 0 };
  const cycle = (frames, extraFn) => {
    for (let i = 0; i < frames; i++) {
      if (i % 90 === 0) {
        const clip = order[at.k++ % order.length];
        for (const a of cast) a.anim.play(clip, { fade: 0.15 });
      }
      for (const a of cast) {
        a.fig.root.position.z += 0.02;
        a.anim.update(1 / 60);
        a.fig.dress.update(1 / 60);
      }
      if (extraFn) extraFn(i);
    }
  };
  cycle(4000);
  const session = new Session();
  session.connect();
  const objects = async (frames, extraFn) => {
    await session.post("HeapProfiler.startSampling", { samplingInterval: 16, includeObjectsCollectedByMajorGC: true, includeObjectsCollectedByMinorGC: true });
    cycle(frames, extraFn);
    const { profile } = await session.post("HeapProfiler.stopSampling");
    const where = new Map();
    (function walk(node, inside) {
      const url = node.callFrame.url;
      const own = url.includes("/web/js/chars/") ? "chars" : url.includes("acting.test") ? "test" : inside;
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
  const frames = 900;
  const clean = await objects(frames);
  const keep = [];
  const leaky = await objects(frames, (i) => (keep[i & 7] = [i, i, i, i]));
  session.disconnect();
  assert.ok(leaky.test > frames * 0.7, `control: ${leaky.test} arrays seen for ${frames} allocated`);
  assert.ok(clean.chars < frames / 4, `${clean.chars} objects over ${frames} frames of three characters`);
});
