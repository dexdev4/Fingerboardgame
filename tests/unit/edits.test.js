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
  const { src, ...bend } = r.ops[0];
  assert.equal(src.group, "knees");
  assert.deepEqual(bend, { type: "bend", bones: ["LeftLeg"], degrees: 25, label: "Bent the left knee 25° more" });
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

/** Run a conversation: each prompt sees the tweaks left by the ones before. */
function chat(...prompts) {
  let edits = [];
  const replies = [];
  for (const t of prompts) {
    const r = parsePrompt(t, { edits, duration: 4 });
    if (r.editsChanged) edits = r.edits;
    replies.push(r);
  }
  return { edits, replies, last: replies.at(-1) };
}
const labels = (c) => c.edits.map((e) => e.label);

test("parser follows the conversation: more, less, again, the other way, new amounts", () => {
  assert.deepEqual(labels(chat("raise the left arm 20 degrees", "more")), ["Raised the left arm 30°"]);
  assert.deepEqual(labels(chat("raise the left arm 20 degrees", "a bit less")), ["Raised the left arm 15°"]);
  assert.deepEqual(labels(chat("raise the left arm 20 degrees", "a lot more")), ["Raised the left arm 40°"]);
  assert.deepEqual(labels(chat("raise the arms 20°", "again")), ["Raised both arms 20°", "Raised both arms 20°"]);
  let c = chat("raise the arms 20°", "no, the other way");
  assert.equal(c.edits[0].dir, "down");
  assert.deepEqual(labels(c), ["Lowered both arms 20°"]);
  assert.deepEqual(labels(chat("bend the knees", "the opposite")), ["Straightened both knees by 15°"]);
  assert.deepEqual(labels(chat("lean left", "the other way")), ["Leans right 10°"]);
  assert.equal(chat("slow it down", "the other way").edits[0].factor, 1.25);
  assert.deepEqual(labels(chat("raise the right arm", "make it 40")), ["Raised the right arm 40°"]);
  assert.deepEqual(labels(chat("raise the right arm", "actually 25 degrees instead")), ["Raised the right arm 25°"]);
  assert.equal(chat("make it 2x faster", "make it 3x").edits[0].factor, 3);
  assert.equal(chat("hold the last pose", "2 seconds").edits[0].seconds, 2);
  assert.match(chat("more").last.notes[0], /no tweak yet/);
  assert.match(chat("mirror it", "more").last.notes[0], /no amount/);
});

test("parser follows the conversation: other side, other parts, pronouns", () => {
  let c = chat("raise the left arm 20 degrees", "the other one too");
  assert.deepEqual(c.edits.map((e) => e.bones.join()), ["LeftArm", "RightArm"]);
  assert.equal(c.edits[1].degrees, 20);
  c = chat("raise the left arm", "the other side instead");
  assert.deepEqual(c.edits.map((e) => e.bones.join()), ["RightArm"]);
  c = chat("raise the right arm 25°", "and the left leg");
  assert.deepEqual([c.edits[1].bones, c.edits[1].degrees], [["LeftUpLeg"], 25]);
  c = chat("bend the knees 20 degrees", "same for the elbows");
  assert.deepEqual(c.edits[1].bones, ["LeftForeArm", "RightForeArm"]);
  c = chat("exaggerate the arms by 50%", "the legs too");
  assert.equal(c.edits[1].factor, 1.5);
  assert.deepEqual(c.edits[1].bones, ["LeftUpLeg", "LeftLeg", "LeftFoot", "RightUpLeg", "RightLeg", "RightFoot"]);
  c = chat("raise the left arm", "now bend it");
  assert.deepEqual(c.edits[1].bones, ["LeftForeArm"]);
  c = chat("raise the arms, then bend them 30 degrees");
  assert.deepEqual([c.edits[1].type, c.edits[1].degrees, c.edits[1].bones.length], ["bend", 30, 2]);
});

test("parser removes tweaks by name or position", () => {
  assert.deepEqual(labels(chat("make it loop", "mirror it", "remove the loop")), ["Mirrored (left ↔ right)"]);
  assert.deepEqual(labels(chat("make it loop", "dont loop")), []);
  assert.deepEqual(labels(chat("mirror it", "undo the mirror")), []);
  assert.deepEqual(labels(chat("slow it down", "raise the arms", "get rid of the speed change")), ["Raised both arms 15°"]);
  assert.deepEqual(labels(chat("make it loop", "raise the arms", "bend the knees", "delete the second tweak")), ["Seamless loop (0.3 s blend)", "Bent both knees 15° more"]);
  assert.deepEqual(labels(chat("raise the arms", "bend the knees", "remove the knee bend")), ["Raised both arms 15°"]);
  assert.match(chat("remove the loop").last.notes[0], /no loop tweak/);
  // Not removals: a new trim, and lowering the arms.
  assert.equal(chat("cut the first 2 seconds").edits[0].type, "trim");
  assert.equal(chat("raise the arms", "drop the arms").edits.length, 2);
});

test("parser understands complaints, moods, lengths, typos and polite wording", () => {
  const p = (t, ctx) => parsePrompt(t, ctx);
  assert.equal(p("the arms are too low").ops[0].dir, "up");
  assert.equal(p("his left leg is way too high").ops[0].dir, "down");
  assert.equal(p("the knees are too bent").ops[0].degrees, -15);
  assert.equal(p("the head is too low").ops[0].degrees, -15); // looks up
  assert.equal(p("its too fast").ops[0].factor, 0.75);
  assert.equal(p("it's too slow").ops[0].factor, 1.25);
  assert.deepEqual(p("too jittery").settings.smoothing, { delta: 0.2 });
  assert.equal(p("the movement is too subtle").ops[0].factor, 1.3);
  assert.equal(p("the hands are too far apart").ops[0].dir, "in");

  const tired = p("make it look tired").ops;
  assert.deepEqual(tired.map((o) => o.type), ["rotate", "rotate", "amplify", "speed"]);
  assert.ok(tired.every((o) => o.label.startsWith("Tired: ") && o.mood === "Tired"));
  assert.equal(p("walk like a zombie").ops[0].dir, "forward");
  const c = chat("walk like a zombie", "too much");
  assert.ok(c.edits.every((o) => o.mood === "Zombie") && c.edits[0].degrees === 35, "“too much” tones down the whole mood");
  assert.deepEqual(labels(chat("make it look sad", "raise the arms", "remove the sad mood")), ["Raised both arms 15°"]);

  assert.equal(p("make it 2 seconds long", { duration: 4 }).ops[0].factor, 2);
  assert.equal(p("make it last 8 seconds", { duration: 4 }).ops[0].factor, 0.5);

  assert.deepEqual(p("rasie the arsm 20 degres").ops.map((o) => [o.dir, o.degrees]), [["up", 20]]);
  assert.equal(p("slwo it donw").ops[0].type, "speed");
  assert.equal(p("bnd the knes").ops[0].type, "bend");
  assert.equal(p("could you please mirorr it").ops[0].type, "mirror");
  assert.equal(p("I'd like the arms to be raised a little").ops[0].degrees, 7.5);
  assert.equal(p("crouch more").ops[0].type, "bend");
  assert.equal(p("wider stance").ops[0].dir, "out");
  assert.equal(p("speed it up").ops[0].factor, 1.25);
  assert.deepEqual(p("all four limbs up 10 degrees").ops.map((o) => o.bones[0]), ["LeftArm", "LeftUpLeg"]);

  // Help and hints instead of a dead end.
  assert.match(p("help").notes[0], /own words/);
  assert.match(p("the head").notes[0], /What should the head do/);
  assert.match(p("rais the legs").ops[0]?.label || "", /Raised both legs/);
});

test("parser turns level and foot lock requests into clean-up settings", () => {
  const set = (t) => parsePrompt(t).settings;
  assert.deepEqual(set("keep the shoulders level"), { levelShoulders: true });
  assert.deepEqual(set("lock the hips"), { levelHips: true });
  assert.deepEqual(set("level the hips and the head"), { levelHips: true, levelHead: true });
  assert.deepEqual(set("dont let the head tilt"), { levelHead: true });
  assert.deepEqual(set("stop the hips tilting"), { levelHips: true });
  assert.deepEqual(set("unlock the head"), { levelHead: false });
  assert.deepEqual(set("keep the sholders levle"), { levelShoulders: true });
  assert.deepEqual(set("level everything"), { levelHips: true, levelShoulders: true, levelHead: true });
  assert.deepEqual(set("the feet are sliding"), { footLock: true });
  assert.deepEqual(set("stop the feet sliding"), { footLock: true });
  assert.deepEqual(set("let the feet slide"), { footLock: false });
  assert.deepEqual(set("foot lock off"), { footLock: false });
  // Pose tweaks with the same words stay pose tweaks.
  assert.equal(parsePrompt("tilt the head left").ops.length, 1);
  assert.deepEqual(parsePrompt("tilt the head left").settings, {});
});

test("parser switches human joint limits on and off", () => {
  const set = (t) => parsePrompt(t).settings;
  for (const t of ["make the joints human like", "keep the joints realistic", "no impossible poses", "stop the knees bending backwards",
    "the elbows bend the wrong way", "realistic jionts please", "only humanly possible poses"]) assert.deepEqual(set(t), { humanLimits: true }, t);
  for (const t of ["turn off the joint limits", "allow impossible poses", "let the joints bend freely", "rubber limbs"]) assert.deepEqual(set(t), { humanLimits: false }, t);
  // Bending tweaks stay tweaks ("bending" isn't read as "blending").
  assert.match(parsePrompt("bend the knees more").ops[0].label, /Bent both knees/);
  assert.equal(parsePrompt("stop bending the knees").settings.blend, undefined);
});

test("parser blends captures with stock animations from plain words", () => {
  const blend = (t) => parsePrompt(t).settings.blend;
  assert.equal(blend("make it sitting").stock, "sitChair");
  assert.deepEqual(blend("sit down").parts, ["root", "hips", "legs"]);
  assert.equal(blend("sitting cross legged").stock, "sitFloor");
  assert.equal(blend("kneel on one knee").stock, "kneelOne");
  assert.equal(blend("lie down").stock, "lieBack");
  assert.deepEqual(blend("lie down").parts, ["root", "hips", "spine", "legs"]);
  assert.equal(blend("lying face down").stock, "lieFront");
  assert.equal(blend("lying on the side").stock, "lieSide");
  assert.equal(blend("while walking").stock, "walk");
  assert.equal(blend("keep running").stock, "run");
  assert.equal(blend("blend it with the arms crossed pose").stock, "armsCrossed");
  assert.deepEqual(blend("blend it with the arms crossed pose").parts, ["arms"]);
  assert.equal(blend("stand up"), null);
  assert.equal(blend("remove the sitting"), null);
  // Existing phrases keep their meaning.
  assert.equal(parsePrompt("sit lower").settings.blend, undefined);
  assert.equal(parsePrompt("walk like a zombie").settings.blend, undefined);
  assert.ok(parsePrompt("walk like a zombie").ops.length > 0);
});

test("parser limits pose tweaks to a time window", () => {
  const range = (t) => chat(t).edits.map((e) => e.range && [e.range.from, e.range.to]);
  assert.deepEqual(range("raise the arms in the first second"), [[0, 1]]);
  assert.deepEqual(range("lean forward at the end"), [[3, 4]]);
  assert.deepEqual(range("bend the knees between 1 and 2.5 seconds"), [[1, 2.5]]);
  assert.deepEqual(range("from 1 to 2 seconds look left"), [[1, 2]]);
  assert.deepEqual(range("lean back after 2 seconds"), [[2, 4]]);
  assert.deepEqual(range("raise the arms before 1.5 s"), [[0, 1.5]]);
  assert.deepEqual(range("lean forward in the second half"), [[2, 4]]);
  assert.deepEqual(range("bend the knees in the last half second"), [[3.5, 4]]);
  assert.deepEqual(range("raise the arms and lean forward at the end"), [[3, 4], [3, 4]]);
  assert.match(chat("raise the arms in the first second").edits[0].label, /\(0–1 s\)$/);
  // Whole-clip operations keep their own meaning of start/end.
  assert.equal(chat("cut the first second").edits[0].type, "trim");
  assert.equal(chat("hold the last pose for 1 second").edits[0].type, "hold");
  // Follow-ups: limit the last tweak, or make it whole again; the window survives "more" and "the other way".
  assert.deepEqual(chat("raise the arms 20 degrees", "only in the first second").edits[0].range, { from: 0, to: 1 });
  assert.equal(chat("raise the arms in the first second", "throughout").edits[0].range, undefined);
  let c = chat("raise the left arm 20 degrees at the end", "more", "the other way");
  assert.deepEqual([c.edits[0].dir, c.edits[0].degrees, c.edits[0].range], ["down", 30, { from: 3, to: 4 }]);
  c = chat("raise the left arm at the end", "now the right arm");
  assert.deepEqual(c.edits[1].range, { from: 3, to: 4 });
  assert.match(chat("mirror it", "only at the start").last.notes[0], /whole clip/);
});

test("a windowed tweak only changes its part of the clip, easing in and out", () => {
  const clip = still(armsDown, 61); // 2 s at 30 fps
  const out = applyEdits(clip, [{ type: "aim", bones: ["LeftArm"], dir: "up", degrees: 40, range: { from: 1, to: 2 } }]);
  const el = (f) => elevation(dirOf(fk(out, f), "LeftArm", "LeftForeArm"));
  assert.ok(Math.abs(el(0) + 90) < 0.5 && Math.abs(el(20) + 90) < 0.5, "untouched before the window");
  assert.ok(Math.abs(el(45) + 50) < 0.5 && Math.abs(el(60) + 50) < 0.5, "fully applied inside it");
  assert.ok(el(30) > -89 && el(30) < -51, "eases in at the edge");
  assert.ok(Math.abs(sole(out, 45) - sole(out, 0)) < 1e-6, "feet stay on the floor");
});

test("parser changes earlier tweaks by name, not just the last one", () => {
  let c = chat("lean forward 10 degrees", "raise the arms 20 degrees", "more lean");
  assert.deepEqual(labels(c), ["Leans forward 15°", "Raised both arms 20°"]);
  c = chat("lean forward 10 degrees", "raise the arms", "make the lean 25 degrees");
  assert.equal(c.edits[0].degrees, 25);
  c = chat("look left 20 degrees", "bend the knees", "flip the head turn");
  assert.equal(c.edits[0].label, "Head turned right 20°");
  c = chat("lean forward 20 degrees", "raise the arms", "the lean is too much");
  assert.equal(c.edits[0].degrees, 10);
  c = chat("slow it down", "raise the arms", "set the speed to 1.5x");
  assert.equal(c.edits[0].factor, 1.5);
  c = chat("raise the left arm 20 degrees", "bend the knees", "the left arm a bit less");
  assert.equal(c.edits[0].degrees, 15);
  c = chat("make it look tired", "mirror it", "less of the tired look");
  assert.ok(c.edits.filter((e) => e.mood).every((e) => !/tone down 25%/.test(e.label)) && c.edits.length === 5);
  // A new instruction with a verb is still a new tweak.
  assert.equal(chat("lean forward", "raise the arms", "lean left").edits.length, 3);
});

test("parser understands exceptions, questions and bulk removals", () => {
  const ex = chat("exaggerate everything but the legs").edits[0];
  assert.ok(ex.bones.includes("LeftArm") && !ex.bones.includes("LeftUpLeg") && !ex.bones.includes("RightLeg"));
  assert.match(ex.label, /except both legs/);
  assert.ok(chat("tone down everything except the head").edits[0].bones.every((b) => !["Neck", "Head"].includes(b)));
  let c = chat("raise the arms", "make it loop", "what have I changed?");
  assert.match(c.last.notes[0], /2 tweaks so far: 1\. Raised both arms 15°; 2\. Seamless loop/);
  assert.match(chat("slow it down by half, how long is it?").last.notes[0], /about 8 s/);
  assert.match(chat("2x speed", "how fast is it").last.notes[0], /2× the captured speed/);
  assert.match(chat("how fast is it").last.notes[0], /speed it was captured/);
  assert.deepEqual(labels(chat("make it loop", "mirror it", "raise the arms", "undo the last 2 tweaks")), ["Seamless loop (0.3 s blend)"]);
  assert.deepEqual(labels(chat("make it loop", "mirror it", "raise the arms", "keep only the mirror")), ["Mirrored (left ↔ right)"]);
  assert.deepEqual(labels(chat("make it loop", "lean forward", "raise the arms", "remove everything except the lean")), ["Leans forward 10°"]);
});
