// Two people in one video: telling them apart frame to frame (pose/people.js), putting both in
// one scene (take.js placeScene), tweaks for one person, and files with both rigs.

import assert from "node:assert/strict";
import test from "node:test";
import { createRequire } from "node:module";

import { qfromAxisAngle, qmul, qrotate } from "../../web/js/motion/math.js";
import { BONES, BONE_INDEX as B } from "../../web/js/motion/skeleton.js";
import { assignPeople, colourDistance } from "../../web/js/pose/people.js";
import { createTake, packFrames, peopleCount, personFrames, solveWithSettings, unpackFrames } from "../../web/js/motion/take.js";
import { parsePrompt } from "../../web/js/motion/prompt.js";
import { focalLength } from "../../web/js/motion/depth.js";
import { exportGLB } from "../../web/js/export/gltf.js";
import { exportFBX } from "../../web/js/export/fbx.js";
import { readFBX } from "../../web/js/export/fbx_binary.js";
import { poseLandmarks, rng, toMediaPipeWorld } from "./synthetic.js";

const require = createRequire(import.meta.url);
const DEG = Math.PI / 180;
const ASPECT = 16 / 9;
const CAM = [0, 1.1, 4]; // phone at 1.1 m, 4 m in front of the origin, looking along −Z
const focal = focalLength(ASPECT);

/** What the camera sees of a person standing at `root` (rig coords) with pose `local`. */
function see(local, root) {
  const { P } = poseLandmarks(local, root);
  const image = P.map((p) => {
    const d = CAM[2] - p[2];
    return [(ASPECT / 2 + (focal * (p[0] - CAM[0])) / d) / ASPECT, 0.5 - (focal * (p[1] - CAM[1])) / d];
  });
  // The detector reports each person as if they stood straight ahead of the camera: their 3D
  // pose turned by the angle of the camera's ray to them.
  const ray = Math.atan2(root[0] - CAM[0], CAM[2] - root[2]);
  const seen = local.map((q) => q.slice());
  seen[0] = qmul(qfromAxisAngle([0, 1, 0], ray), local[0]);
  const { P: Pw } = poseLandmarks(seen, root);
  return { world: toMediaPipeWorld(Pw), image, vis: P.map(() => 0.99) };
}

const standing = (yawDeg = 0) => {
  const q = BONES.map(() => [0, 0, 0, 1]);
  q[0] = qfromAxisAngle([0, 1, 0], yawDeg * DEG);
  q[B.LeftArm] = qfromAxisAngle([0, 0, 1], -70 * DEG);
  q[B.RightArm] = qfromAxisAngle([0, 0, 1], 70 * DEG);
  return q;
};

test("assignPeople keeps each person's identity when they meet, one hides behind the other, and they part again", () => {
  const rand = rng(7);
  const n = 120;
  const shirts = { a: [0.8, 0.15, 0.1, 0.2, 0.2, 0.3], b: [0.1, 0.3, 0.8, 0.6, 0.55, 0.4] };
  const results = [];
  for (let f = 0; f < n; f++) {
    // A walks in from the left, B from the right; they meet in the middle (B hidden behind A
    // for 12 frames) and walk back the way they came: a constant-velocity guess would swap them.
    const u = f < 60 ? f / 60 : (120 - f) / 60;
    const xa = -1.2 + 1.15 * u, xb = 1.2 - 1.15 * u;
    const dets = [];
    const add = (id, x) => {
      const d = see(standing(id === "a" ? 90 : -90), [x, 0.95, 0]);
      d.colour = shirts[id].map((v) => v + (rand() - 0.5) * 0.06);
      d.id = id;
      dets.push(d);
    };
    add("a", xa);
    if (f < 54 || f > 66) add("b", xb);
    // A doubled-up pose on A now and then (the detector does this): must be ignored.
    if (f % 17 === 5) {
      const ghost = see(standing(90), [xa + 0.02, 0.95, 0.01]);
      ghost.vis = ghost.vis.map(() => 0.6);
      ghost.id = "a-ghost";
      dets.push(ghost);
    }
    results.push(rand() < 0.5 ? dets.reverse() : dets); // the detector's order means nothing
  }
  const { people, found } = assignPeople(results, { people: 2, aspect: ASPECT, fps: 30 });
  const ids = people.map((p) => new Set(p.filter(Boolean).map((d) => d.id)));
  console.log(`  people: ${ids.map((s) => [...s].join("+")).join(" | ")}, found ${found.join(", ")} frames`);
  assert.deepEqual([...ids[0]], ["a"], "person 1 (left at the start) is always A");
  assert.deepEqual([...ids[1]], ["b"], "person 2 is always B");
  assert.equal(found[0], n);
  assert.equal(found[1], n - 13);
});

test("assignPeople follows a crossing by position alone (no colours) and orders people left to right", () => {
  const n = 90;
  const results = [];
  for (let f = 0; f < n; f++) {
    const xa = 1.0 - (2 * f) / n, xb = -1.0 + (2 * f) / n; // A starts on the right, B on the left; they cross
    const a = see(standing(), [xa, 0.95, -0.5]);
    a.id = "a";
    const b = see(standing(), [xb, 0.95, 0.3]);
    b.id = "b";
    results.push(f % 2 ? [a, b] : [b, a]);
  }
  const { people } = assignPeople(results, { people: 2, aspect: ASPECT, fps: 30 });
  assert.ok(people[0].every((d) => d.id === "b"), "person 1 = B, who started on the left");
  assert.ok(people[1].every((d) => d.id === "a"));
});

test("colour signatures: same clothes are close, different clothes far", () => {
  assert.ok(colourDistance([0.8, 0.1, 0.1, 0.2, 0.2, 0.2], [0.78, 0.12, 0.1, 0.21, 0.2, 0.2]) < 0.03);
  assert.ok(colourDistance([0.8, 0.1, 0.1, 0.2, 0.2, 0.2], [0.1, 0.2, 0.8, 0.2, 0.2, 0.2]) > 0.3);
  assert.equal(colourDistance([0.5, 0.5, 0.5, NaN, NaN, NaN], [NaN, NaN, NaN, 0.1, 0.1, 0.1]), 0, "nothing seen in common");
});

/** A two-person take: person 1 on the left facing right, person 2 on the right facing left. */
function duo(n = 45, moveB = 0) {
  const p1 = [], p2 = [];
  for (let f = 0; f < n; f++) {
    p1.push(see(standing(90), [-0.8, 0.95, 0]));
    p2.push(see(standing(-90), [0.8 + (moveB * f) / (n - 1), 0.95, -0.4]));
  }
  return createTake({ name: "Duo", fps: 30, width: 1920, height: 1080, duration: n / 30, frames: p1, others: [p2] });
}

const facing = (clip, f = 0) => {
  const d = qrotate(clip.local[f][0], [0, 0, 1]);
  return Math.atan2(d[0], d[2]) / DEG; // 0 = toward the camera, +90 = toward +X (screen right)
};

test("two people share one scene: where each stood, facing each other, in place and following movement", () => {
  const take = duo(45, 0.6);
  assert.equal(peopleCount(take), 2);
  const clip = solveWithSettings(take);
  assert.equal(clip.people.length, 2);
  const [a, b] = clip.people;
  assert.equal(a.frameCount, b.frameCount);
  const gap = [b.root[0][0] - a.root[0][0], b.root[0][2] - a.root[0][2]];
  console.log(`  in place: gap ${gap.map((v) => v.toFixed(2)).join(", ")} m (true 1.90, −0.40 at the middle of B's walk); facing ${facing(a).toFixed(0)}°, ${facing(b).toFixed(0)}°`);
  assert.ok(Math.abs(gap[0] - 1.9) < 0.2, "side by side as in the video (B's average spot)");
  assert.ok(Math.abs(gap[1] + 0.4) < 0.25, "B a little further back");
  assert.ok(Math.abs(a.root[0][0] + b.root[0][0]) < 0.05, "centred between them");
  assert.ok(Math.abs(facing(a) - 90) < 12 && Math.abs(facing(b) + 90) < 12, "they face each other");
  assert.ok(a.root.every((r) => r[0] === a.root[0][0]) && b.root.every((r) => r[0] === b.root[0][0]), "in place: no travel");

  take.settings.root = "track";
  take.settings.footLock = false; // B glides sideways without stepping: a foot lock would hold B's feet still
  const tr = solveWithSettings(take).people;
  const travelA = tr[0].root.at(-1)[0] - tr[0].root[0][0];
  const travelB = tr[1].root.at(-1)[0] - tr[1].root[0][0];
  const startGap = tr[1].root[0][0] - tr[0].root[0][0];
  console.log(`  following movement: start gap ${startGap.toFixed(2)} m (true 1.60), travel A ${travelA.toFixed(2)} m, B ${travelB.toFixed(2)} m (true 0, 0.60)`);
  assert.ok(Math.abs(startGap - 1.6) < 0.2);
  assert.ok(Math.abs(travelA) < 0.08 && Math.abs(travelB - 0.6) < 0.1);
});

test("a tweak for one person leaves the other alone; timing tweaks keep both in sync", () => {
  const take = duo(40);
  const before = solveWithSettings(take);
  let r = parsePrompt("person 2 raise the arms 30 degrees", { edits: [], duration: 1.3, people: 2, person: null });
  assert.equal(r.edits[0].who, 1);
  assert.equal(r.person, 1);
  r = parsePrompt("half speed", { edits: r.edits, duration: 1.3, people: 2, person: 1 });
  assert.equal(r.edits[1].who, undefined, "speed is for everyone");
  take.settings.edits = r.edits;
  const after = solveWithSettings(take);
  const [a0, b0] = before.people, [a1, b1] = after.people;
  assert.equal(a1.frameCount, b1.frameCount, "same length");
  assert.ok(a1.frameCount > a0.frameCount * 1.8, "both slowed down");
  const arm = (c, f) => qrotate(c.local[f][B.LeftArm], [1, 0, 0]);
  const ang = (u, v) => Math.acos(Math.max(-1, Math.min(1, u[0] * v[0] + u[1] * v[1] + u[2] * v[2]))) / DEG;
  assert.ok(ang(arm(a0, 0), arm(a1, 0)) < 1, "person 1's arms untouched");
  assert.ok(ang(arm(b0, 0), arm(b1, 0)) > 20, "person 2's arms raised");
  // Follow-ups keep the person; "both of them" moves the tweak to everyone.
  r = parsePrompt("more", { edits: take.settings.edits.slice(0, 1), people: 2, person: 1 });
  assert.equal(r.edits[0].who, 1);
  r = parsePrompt("both of them", { edits: r.edits, people: 2, person: 1 });
  assert.equal(r.edits[0].who, undefined);
  r = parsePrompt("lean forward for the other person", { edits: [], people: 2, person: 1 });
  assert.equal(r.edits[0].who, 0);
  r = parsePrompt("remove person 1s tweaks", { edits: r.edits, people: 2, person: 0 });
  assert.equal(r.edits.length, 0);
});

test("two people survive saving (packed frames) and export as two rigs in FBX and GLB", async () => {
  const take = duo(30);
  const others = take.others.map((fr) => unpackFrames(packFrames(fr)));
  assert.equal(personFrames({ ...take, others }, 1).filter((f) => f.world).length, 30);
  const clip = solveWithSettings(take);
  const glb = exportGLB(clip, { name: "Duo" });
  const report = await require("gltf-validator").validateBytes(glb);
  assert.equal(report.issues.numErrors, 0, JSON.stringify(report.issues.messages.filter((m) => m.severity === 0).slice(0, 3)));
  const jsonLen = new DataView(glb.buffer, glb.byteOffset).getUint32(12, true);
  const gltf = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + jsonLen)));
  assert.equal(gltf.skins.length, 2);
  assert.equal(gltf.animations[0].channels.length, 2 * (BONES.length + 1));
  assert.ok(gltf.nodes.some((nd) => nd.name === "Person1_Hips") && gltf.nodes.some((nd) => nd.name === "Person2_LeftArm"));

  const { nodes } = readFBX(exportFBX(clip, { name: "Duo" }));
  const objs = nodes.find((nd) => nd.name === "Objects").children;
  const limbs = objs.filter((o) => o.name === "Model" && o.props[2].v === "LimbNode").map((o) => o.props[1].v.split("\u0000")[0]);
  assert.equal(limbs.length, 2 * BONES.length);
  assert.ok(limbs.includes("Person1_Hips") && limbs.includes("Person2_Head"));
  assert.equal(objs.filter((o) => o.name === "AnimationCurve").length, 2 * (BONES.length * 3 + 3));
  assert.equal(objs.filter((o) => o.name === "Pose").length, 2, "a bind pose per mannequin");
  const ids = new Set(objs.map((o) => o.props[0].v).concat([0n]));
  for (const c of nodes.find((nd) => nd.name === "Connections").children) assert.ok(ids.has(c.props[1].v) && ids.has(c.props[2].v), "dangling connection");
});
