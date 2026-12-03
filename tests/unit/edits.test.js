// Prompt tweaks: the parser turns words into the right edits, and each edit does what it says on
// the skeleton (directions, amounts, timing), keeping the feet on the floor.

import assert from "node:assert/strict";
import test from "node:test";

import { angle, normalize, qangle, qfromAxisAngle, qrotate, sub } from "../../web/js/motion/math.js";
import { BONE_INDEX as B, BONES, REST_HIPS_HEIGHT, forwardKinematics } from "../../web/js/motion/skeleton.js";
import { lowestSole } from "../../web/js/motion/solver.js";
import { applyEdits } from "../../web/js/motion/edits.js";
import { parsePrompt } from "../../web/js/motion/prompt.js";
import { exportFBX } from "../../web/js/export/fbx.js";
import { exportBVH } from "../../web/js/export/bvh.js";
import { sampleClip } from "./sample_clip.js";

const DEG = 180 / Math.PI;
const idPose = () => BONES.map(() => [0, 0, 0, 1]);

/** A clip holding one pose (optionally changed by `tweak`) for n frames, feet on the floor. */
function still(tweak = () => {}, n = 10) {
  const local = [];
  const root = [];
  for (let f = 0; f < n; f++) {
    const q = idPose();
    tweak(q, f);
    local.push(q);
    root.push([0, REST_HIPS_HEIGHT - lowestSole(forwardKinematics(q, [0, REST_HIPS_HEIGHT, 0])), 0]);
  }
  return { fps: 30, frameCount: n, local, root };
}
const fk = (c, f = 0) => forwardKinematics(c.local[f], c.root[f]);
const dirOf = (k, a, b) => normalize(sub(k.pos[B[b]], k.pos[B[a]]));
const elevation = (d) => Math.asin(d[1]) * DEG;
const sole = (c, f = 0) => lowestSole(fk(c, f));
const armsDown = (q) => {
  q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -Math.PI / 2);
  q[B.RightArm] = qfromAxisAngle([0, 0, 1], Math.PI / 2);
};

test("parser: everyday phrases become the right tweaks", () => {
  const p = (t) => parsePrompt(t);
  let r = p("raise the arms 20 degrees and make it loop");
  assert.deepEqual(r.ops.map((o) => o.type), ["aim", "loop"]);
  assert.equal(r.ops[0].dir, "up");
  assert.equal(r.ops[0].degrees, 20);
  assert.deepEqual(r.ops[0].bones, ["LeftArm", "RightArm"]);

  r = p("slow it down by half, then mirror it");
  assert.deepEqual(r.ops.map((o) => [o.type, o.factor]), [["speed", 0.5], ["mirror", undefined]]);
  assert.equal(p("make it twice as fast").ops[0].factor, 2);
  assert.equal(p("make it 3x slower").ops[0].factor, 0.333);
  assert.equal(p("play it at 50% speed").ops[0].factor, 0.5);

  r = p("bend the left knee 25°, lean forward a bit, less jitter");
  assert.deepEqual(r.ops[0], { type: "bend", bones: ["LeftLeg"], degrees: 25, label: "Bent the left knee 25° more" });
  assert.equal(r.ops[1].type, "rotate");
  assert.equal(r.ops[1].degrees, 5); // "a bit" halves the default 10°
  assert.deepEqual(r.settings.smoothing, { delta: 0.2 });

  r = p("raise the arms and legs ten degrees");
  assert.deepEqual(r.ops.map((o) => [o.bones.join(), o.degrees]), [["LeftArm,RightArm", 10], ["LeftUpLeg,RightUpLeg", 10]]);

  assert.deepEqual(p("cut the first half second and hold the end for 2 seconds").ops.map((o) => [o.type, o.where, o.seconds]),
    [["trim", "start", 0.5], ["hold", "end", 2]]);
  assert.equal(p("turn around").ops[0].degrees, 180);
  assert.equal(p("face right").ops[0].degrees, -90);
  assert.equal(p("straighten the knees fully").ops[0].degrees, -180);
  assert.equal(p("exaggerate the arms by 50%").ops[0].factor, 1.5);
  assert.equal(p("tone it down").ops[0].bones, null);
  assert.equal(p("flip left and right").ops[0].type, "mirror");
  assert.equal(p("keep it in place").settings.root, "inplace");
  assert.equal(p("follow the movement").settings.root, "track");
  assert.deepEqual(p("no smoothing").settings.smoothing, { value: 0 });
  assert.equal(p("guess the hidden parts").settings.visibleOnly, false);
  assert.equal(p("animate the legs even though they're cut off").settings.visibleOnly, false);
  assert.equal(p("only animate what you can see").settings.visibleOnly, true);
  assert.equal(p("dont guess").settings.visibleOnly, true);
  assert.equal(p("undo").action, "undo");
  assert.equal(p("reset everything").action, "reset");
  assert.deepEqual(p("do a backflip").unknown, ["do a backflip"]);
  assert.deepEqual(p("").ops, []);
});

test("raise / lower / spread / forward swing a limb by the asked angle", () => {
  const tpose = still();
  const up = applyEdits(tpose, [{ type: "aim", bones: ["LeftArm", "RightArm"], dir: "up", degrees: 20 }]);
  assert.ok(Math.abs(elevation(dirOf(fk(up), "LeftArm", "LeftForeArm")) - 20) < 0.01);
  assert.ok(Math.abs(elevation(dirOf(fk(up), "RightArm", "RightForeArm")) - 20) < 0.01);
  // Never past the target: "up 120°" from a T-pose stops pointing straight up.
  const over = applyEdits(tpose, [{ type: "aim", bones: ["LeftArm"], dir: "up", degrees: 120 }]);
  assert.ok(Math.abs(elevation(dirOf(fk(over), "LeftArm", "LeftForeArm")) - 90) < 0.01);

  // Arms hanging straight down: "raise" swings them out to the sides and up.
  const down = still(armsDown);
  const raised = applyEdits(down, [{ type: "aim", bones: ["LeftArm", "RightArm"], dir: "up", degrees: 30 }]);
  const dl = dirOf(fk(raised), "LeftArm", "LeftForeArm");
  assert.ok(Math.abs(elevation(dl) - -60) < 0.01 && dl[0] > 0, `left arm out to its side (+X): ${dl.map((v) => v.toFixed(2))}`);
  assert.ok(dirOf(fk(raised), "RightArm", "RightForeArm")[0] < 0, "right arm out to its side (−X)");

  const fwd = applyEdits(down, [{ type: "aim", bones: ["LeftArm"], dir: "forward", degrees: 90 }]);
  assert.ok(angle(dirOf(fk(fwd), "LeftArm", "LeftForeArm"), [0, 0, 1]) < 1e-6, "pointing straight forward (+Z)");
  const legs = applyEdits(still(), [{ type: "aim", bones: ["LeftUpLeg"], dir: "forward", degrees: 40 }]);
  const thigh = dirOf(fk(legs), "LeftUpLeg", "LeftLeg");
  assert.ok(Math.abs(angle(thigh, [0, -1, 0]) * DEG - 40) < 0.01 && thigh[2] > 0, "leg kicks forward 40°");
});

test("bend / straighten knees and elbows; feet stay on the floor", () => {
  const c = still();
  const bent = applyEdits(c, [{ type: "bend", bones: ["LeftLeg", "RightLeg"], degrees: 30 }]);
  const k = fk(bent);
  const shin = dirOf(k, "LeftLeg", "LeftFoot");
  assert.ok(Math.abs(angle(dirOf(k, "LeftUpLeg", "LeftLeg"), shin) * DEG - 30) < 0.01, "knee bent 30°");
  assert.ok(shin[2] < 0, "knee bends the natural way (shin goes back)");
  assert.ok(Math.abs(sole(bent) - 0) < 1e-6, `feet still on the floor (${sole(bent).toFixed(4)} m)`);
  const straight = applyEdits(bent, [{ type: "bend", bones: ["LeftLeg", "RightLeg"], degrees: -180 }]);
  assert.ok(qangle(straight.local[0][B.LeftLeg], [0, 0, 0, 1]) < 1e-6, "fully straightened");
  const elbow = applyEdits(c, [{ type: "bend", bones: ["LeftForeArm", "RightForeArm"], degrees: 45 }]);
  assert.ok(dirOf(fk(elbow), "LeftForeArm", "LeftHand")[2] > 0.6 && dirOf(fk(elbow), "RightForeArm", "RightHand")[2] > 0.6, "forearms fold forward");
});

test("lean, head turn, whole-body turn and shift go the right way", () => {
  const lean = applyEdits(still(), [{ type: "rotate", bones: ["Spine", "Spine1", "Spine2"], axis: "x", degrees: 15, spread: true }]);
  const spineDir = dirOf(fk(lean), "Neck", "Head"); // the full lean is reached at the top of the spine
  assert.ok(Math.abs(angle(spineDir, [0, 1, 0]) * DEG - 15) < 0.5 && spineDir[2] > 0, "leans 15° forward (+Z)");
  const look = applyEdits(still(), parsePrompt("look left 30 degrees").ops);
  const face = qrotate(fk(look).rot[B.Head], [0, 0, 1]);
  assert.ok(face[0] > 0.45, "head turns to the character's left (+X)");
  const up = applyEdits(still(), parsePrompt("look up").ops);
  assert.ok(qrotate(fk(up).rot[B.Head], [0, 0, 1])[1] > 0.2, "look up raises the face");

  const turned = applyEdits(sampleClip(), [{ type: "turn", degrees: 90 }]);
  const f0 = qrotate(fk(turned).rot[B.Hips], [0, 0, 1]);
  const o0 = qrotate(fk(sampleClip()).rot[B.Hips], [0, 0, 1]);
  assert.ok(Math.abs(angle(f0, o0) * DEG - 90) < 0.01, "turned 90°");
  const travel = sub(turned.root[47], turned.root[0]);
  const orig = sub(sampleClip().root[47], sampleClip().root[0]);
  assert.ok(Math.abs(travel[0] - orig[2]) < 1e-9 && Math.abs(travel[2] + orig[0]) < 1e-9, "travel turns with the character");
  const lifted = applyEdits(still(), [{ type: "shift", axis: "y", metres: 0.1 }]);
  assert.ok(Math.abs(sole(lifted) - 0.1) < 1e-9);
});

test("mirror swaps left and right exactly; twice is the original", () => {
  const c = sampleClip();
  const m = applyEdits(c, [{ type: "mirror" }]);
  for (const f of [0, 13, 40]) {
    const a = fk(c, f);
    const b = fk(m, f);
    for (const name of ["LeftHand", "RightHand", "LeftFoot", "Head", "RightToeBase"]) {
      const other = name.startsWith("Left") ? `Right${name.slice(4)}` : name.startsWith("Right") ? `Left${name.slice(5)}` : name;
      const p = a.pos[B[name]];
      const q = b.pos[B[other]];
      assert.ok(Math.abs(p[0] + q[0]) < 1e-9 && Math.abs(p[1] - q[1]) < 1e-9 && Math.abs(p[2] - q[2]) < 1e-9, `${name} mirrored at frame ${f}`);
    }
  }
  const back = applyEdits(m, [{ type: "mirror" }]);
  back.local.forEach((fr, f) => fr.forEach((q, b) => assert.ok(qangle(q, c.local[f][b]) < 1e-6)));
});

test("timing: speed, reverse, trim, hold and loop", () => {
  const c = sampleClip(61, 30); // 2 s
  const fast = applyEdits(c, [{ type: "speed", factor: 2 }]);
  assert.equal(fast.frameCount, 31);
  assert.ok(qangle(fast.local[10][B.LeftArm], c.local[20][B.LeftArm]) < 1e-6, "frame 10 at 2× = original frame 20");
  const slow = applyEdits(c, [{ type: "speed", factor: 0.5 }]);
  assert.equal(slow.frameCount, 121);
  assert.equal(slow.source[121 - 1], 60);
  assert.ok(slow.source.every((s, i) => i === 0 || s >= slow.source[i - 1]), "video preview mapping keeps time order");

  const rev = applyEdits(c, [{ type: "reverse" }]);
  assert.ok(qangle(rev.local[0][B.LeftArm], c.local[60][B.LeftArm]) < 1e-6);
  assert.equal(applyEdits(c, [{ type: "trim", where: "start", seconds: 0.5 }]).frameCount, 46);
  assert.equal(applyEdits(c, [{ type: "trim", where: "end", seconds: 1 }]).frameCount, 31);
  const held = applyEdits(c, [{ type: "hold", where: "end", seconds: 1 }]);
  assert.equal(held.frameCount, 91);
  assert.ok(qangle(held.local[90][B.LeftArm], c.local[60][B.LeftArm]) < 1e-6);

  const before = Math.max(...c.local[60].map((q, b) => qangle(q, c.local[0][b])));
  const looped = applyEdits(c, [{ type: "loop", seconds: 0.3 }]);
  const after = Math.max(...looped.local[60].map((q, b) => qangle(q, c.local[0][b])));
  assert.ok(after < before * 0.15, `the last pose comes back to the first (${(before * DEG).toFixed(0)}° → ${(after * DEG).toFixed(1)}°)`);
  assert.ok(qangle(looped.local[30][B.LeftArm], c.local[30][B.LeftArm]) < 1e-6, "the middle is untouched");
});

test("exaggerate / tone down scale the movement around its average", () => {
  const c = sampleClip();
  const range = (clip) => {
    const qs = clip.local.map((f) => f[B.LeftArm]);
    return Math.max(...qs.map((a) => Math.max(...qs.map((b) => qangle(a, b)))));
  };
  const big = applyEdits(c, [{ type: "amplify", bones: ["LeftArm"], factor: 2 }]);
  const small = applyEdits(c, [{ type: "amplify", bones: ["LeftArm"], factor: 0.5 }]);
  assert.ok(Math.abs(range(big) / range(c) - 2) < 0.05, `2× range (${(range(big) / range(c)).toFixed(2)})`);
  assert.ok(Math.abs(range(small) / range(c) - 0.5) < 0.05, `½ range (${(range(small) / range(c)).toFixed(2)})`);
  const calm = applyEdits(c, parsePrompt("tone it down").ops);
  const bounce = (clip) => Math.max(...clip.root.map((r) => r[1])) - Math.min(...clip.root.map((r) => r[1]));
  assert.ok(bounce(calm) < bounce(c), "whole body: the bounce shrinks too");
});

test("edits chain, never change the input, and the edited clip exports", () => {
  const c = sampleClip();
  const copy = JSON.stringify(c);
  const ops = parsePrompt("raise the arms 10 degrees, bend the knees more, slow it down, mirror it and make it loop").ops;
  assert.equal(ops.length, 5);
  const e = applyEdits(c, ops);
  assert.equal(JSON.stringify(c), copy, "input clip untouched");
  assert.equal(e.frameCount, e.local.length);
  assert.ok(e.frameCount > c.frameCount, "slower = more frames");
  assert.ok(e.local.flat().every((q) => q.every(Number.isFinite)) && e.root.flat().every(Number.isFinite));
  assert.ok(exportFBX(e, { name: "edited" }).length > 1000);
  assert.ok(exportBVH(e).includes(`Frames: ${e.frameCount}`));
  assert.deepEqual(applyEdits(c, [{ type: "nonsense" }]).local, c.local, "unknown ops are ignored");
});
