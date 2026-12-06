// Accuracy benchmark with a known answer: the human preview character performs stock animations
// (whose exact joint rotations we know), filmed by a virtual phone camera from several angles.
// The real MediaPipe detector runs on the rendered frames, and the solver's result is compared
// with the motion we started from.
//
//   node tools/accuracy_bench.mjs detect [names]   renders + detects, caches to .cache/bench/ (~20 min)
//   npm run bench                                  solves the cached detections and prints the errors
//
// Errors: MPJPE = mean joint position error on the rig (hips at the origin, so body facing and
// lean count), "depth" = the part of it along the camera axis, "limb" = mean angle between the
// solved and true limb directions (upper arms, forearms, thighs, shins), "bend" = elbow/knee
// angle error. The renders are of a CG character, so this measures the solver against real
// detector errors, not the whole real-world problem (clothes, light, motion blur).

import { mkdirSync, readFileSync, readdirSync, writeFileSync, existsSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const CACHE = join(HERE, "..", ".cache", "bench");

/** Stock animation × the character's facing (deg; 0 = facing the camera, 90 = side-on). */
const MOVES = ["walk", "run", "jacks", "squat", "wave", "punch", "dance", "jump", "clap", "sneak", "kneelOne", "point", "crouch", "armsCrossed"];
const YAWS = [0, 45, 90, 150];
const FRAMES = 60;

async function detect() {
  const require = createRequire(import.meta.url);
  let playwright;
  try {
    playwright = require("playwright");
  } catch {
    playwright = require("/opt/node-tools/node_modules/playwright");
  }
  const { startServer } = await import("./serve.mjs");
  mkdirSync(CACHE, { recursive: true });
  const server = await startServer(0);
  const browser = await playwright.chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error(String(e)));
  await page.goto(`http://localhost:${server.address().port}/`);
  const only = process.argv[3]?.split(",");
  for (const move of MOVES) {
    for (const yaw of YAWS) {
      const name = `${move}_${yaw}`;
      if (only && !only.some((o) => name.startsWith(o))) continue;
      if (existsSync(join(CACHE, `${name}.json`)) && !only) continue;
      const t0 = Date.now();
      const data = await page.evaluate(async ({ move, yaw, FRAMES }) => {
        const { buildStock } = await import("/js/motion/stock.js");
        const { qfromAxisAngle, qmul } = await import("/js/motion/math.js");
        const { createStudio, loadAvatar } = await import("/js/view/viewer.js");
        const { createDetector } = await import("/js/pose/detector.js");
        const clip = buildStock(move, { root: "inplace" });
        const turn = qfromAxisAngle([0, 1, 0], (yaw * Math.PI) / 180);
        const n = Math.min(FRAMES, clip.frameCount);
        const truth = { fps: clip.fps, frameCount: n, local: [], root: [] };
        for (let f = 0; f < n; f++) {
          const q = clip.local[f].map((r) => r.slice());
          q[0] = qmul(turn, q[0]);
          truth.local.push(q);
          truth.root.push(clip.root[f]);
        }
        await loadAvatar("human");
        const W = 720, H = 405; // the app analyses landscape video at 720 px on the long side
        const studio = createStudio(truth, { width: W, height: H, background: "light", avatar: "human" });
        // A phone's main camera: ~66° across the long side, at chest height, 3.4 m away.
        const cam = studio.camera;
        cam.fov = (2 * Math.atan(Math.tan((33 * Math.PI) / 180) * (H / W)) * 180) / Math.PI;
        cam.aspect = W / H;
        cam.position.set(0, 1.2, 3.4);
        cam.lookAt(0, 0.95, 0);
        cam.updateProjectionMatrix();
        const det = await createDetector("full");
        const frames = [];
        for (let f = 0; f < n; f++) {
          studio.renderFrame(f);
          frames.push((await det.detectFrame(studio.canvas, (f * 1000) / clip.fps)) || { world: null, image: null, vis: null });
        }
        det.close();
        studio.dispose();
        return { fps: clip.fps, aspect: W / H, frames, truth };
      }, { move, yaw, FRAMES });
      writeFileSync(join(CACHE, `${name}.json`), JSON.stringify(data));
      console.log(`${name}: ${data.frames.filter((f) => f.world).length}/${data.frames.length} detected, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
  }
  await browser.close();
  server.close();
}

export async function evaluate(variants, only = null) {
  const { solveTake } = await import("../web/js/motion/solver.js");
  const { forwardKinematics, BONE_INDEX: B } = await import("../web/js/motion/skeleton.js");
  const JOINTS = ["Spine2", "Head", "LeftArm", "LeftForeArm", "LeftHand", "RightArm", "RightForeArm", "RightHand",
    "LeftUpLeg", "LeftLeg", "LeftFoot", "RightUpLeg", "RightLeg", "RightFoot"].map((j) => B[j]);
  const LIMBS = [["LeftArm", "LeftForeArm"], ["LeftForeArm", "LeftHand"], ["RightArm", "RightForeArm"], ["RightForeArm", "RightHand"],
    ["LeftUpLeg", "LeftLeg"], ["LeftLeg", "LeftFoot"], ["RightUpLeg", "RightLeg"], ["RightLeg", "RightFoot"]].map(([a, b]) => [B[a], B[b]]);
  const HINGES = [["LeftArm", "LeftForeArm", "LeftHand"], ["RightArm", "RightForeArm", "RightHand"], ["LeftUpLeg", "LeftLeg", "LeftFoot"], ["RightUpLeg", "RightLeg", "RightFoot"]].map((h) => h.map((j) => B[j]));
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const norm = (a) => Math.hypot(...a);
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0) / (norm(a) * norm(b)))));
  const { qfromAxisAngle, qmul } = await import("../web/js/motion/math.js");
  // The virtual camera looks slightly down (from 1.2 m at the hips, 3.4 m away): the detector
  // sees the body in the camera's frame, so the truth is tilted the same way before comparing.
  const tilt = qfromAxisAngle([1, 0, 0], Math.atan2(1.2 - 0.95, 3.4));
  const files = readdirSync(CACHE).filter((f) => f.endsWith(".json") && (!only || only.some((o) => f.startsWith(o)))).sort();
  const rows = {};
  for (const file of files) {
    const data = JSON.parse(readFileSync(join(CACHE, file), "utf8"));
    data.truth.local = data.truth.local.map((q) => [qmul(tilt, q[0]), ...q.slice(1)]);
    const name = file.replace(".json", "");
    if (!data.frames.some((f) => f.world)) {
      console.log(`${name}: nobody detected, skipped`);
      continue;
    }
    rows[name] = {};
    for (const [label, opts] of Object.entries(variants)) {
      const clip = solveTake({ fps: data.fps, aspect: data.aspect, frames: data.frames }, { smoothing: 0.5, ...opts });
      let mpjpe = 0, depth = 0, limb = 0, bend = 0, cnt = 0;
      for (let f = 0; f < clip.frameCount; f++) {
        const a = forwardKinematics(clip.local[f], [0, 0, 0]).pos;
        const t = forwardKinematics(data.truth.local[f], [0, 0, 0]).pos;
        for (const j of JOINTS) {
          mpjpe += norm(sub(a[j], t[j])) / JOINTS.length;
          depth += Math.abs(a[j][2] - t[j][2]) / JOINTS.length;
        }
        for (const [p, c] of LIMBS) limb += ang(sub(a[c], a[p]), sub(t[c], t[p])) / LIMBS.length;
        for (const [p, m, c] of HINGES) {
          bend += Math.abs(ang(sub(a[m], a[p]), sub(a[c], a[m])) - ang(sub(t[m], t[p]), sub(t[c], t[m]))) / HINGES.length;
        }
        cnt++;
      }
      const deg = 180 / Math.PI;
      rows[name][label] = { mpjpe: (100 * mpjpe) / cnt, depth: (100 * depth) / cnt, limb: (deg * limb) / cnt, bend: (deg * bend) / cnt };
    }
  }
  return rows;
}

function print(rows, variants) {
  const labels = Object.keys(variants);
  const pad = (s, w) => String(s).padStart(w);
  console.log(pad("case", 16) + labels.map((l) => pad(`${l} mpjpe/depth cm, limb/bend °`, 34)).join(""));
  const tot = Object.fromEntries(labels.map((l) => [l, { mpjpe: 0, depth: 0, limb: 0, bend: 0 }]));
  const names = Object.keys(rows);
  for (const name of names) {
    console.log(pad(name, 16) + labels.map((l) => {
      const r = rows[name][l];
      for (const k in r) tot[l][k] += r[k] / names.length;
      return pad(`${r.mpjpe.toFixed(1)} / ${r.depth.toFixed(1)}   ${r.limb.toFixed(1)} / ${r.bend.toFixed(1)}`, 34);
    }).join(""));
  }
  console.log(pad("MEAN", 16) + labels.map((l) => pad(`${tot[l].mpjpe.toFixed(2)} / ${tot[l].depth.toFixed(2)}   ${tot[l].limb.toFixed(2)} / ${tot[l].bend.toFixed(2)}`, 34)).join(""));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "detect") await detect();
  else {
    // "before" = the previous solver: the detector's own depth, no upside-down rejection.
    const variants = { before: { depth: false, rejectFlips: false }, now: {} };
    print(await evaluate(variants), variants);
  }
}
