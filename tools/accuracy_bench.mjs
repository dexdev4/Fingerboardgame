// Accuracy benchmark with a known answer: the human preview character performs stock animations
// (whose exact joint rotations we know), filmed by a virtual phone camera from several angles.
// The real MediaPipe detector runs on the rendered frames, and the solver's result is compared
// with the motion we started from.
//
//   node tools/accuracy_bench.mjs detect [names]        renders + detects, caches to .cache/bench/ (~20 min)
//   node tools/accuracy_bench.mjs detect close [names]  the close-up set (legs out of the picture, ~5 min)
//   npm run bench                                       solves the cached detections and prints the errors
//
// Errors: MPJPE = mean joint position error on the rig (hips at the origin, so body facing and
// lean count), "depth" = the part of it along the camera axis, "limb" = mean angle between the
// solved and true limb directions (upper arms, forearms, thighs, shins), "bend" = elbow/knee
// angle error, "legs" = the knees' and ankles' position error, "jit" = jitter: how much the
// joints' frame-to-frame acceleration differs from the true motion's (mm per frame², lower =
// smoother without losing real motion). The close-up set films from 2.1 m at chest height, so the
// shins and feet are out of the picture and the detector has to guess them ("Guess them" mode).
// The renders are of a CG character, so this measures the solver against real detector errors,
// not the whole real-world problem (clothes, light, motion blur).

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
/** Camera setups: a full-body shot from 3.4 m, and a close-up whose picture ends at the knees. */
export const SETS = {
  far: { dir: CACHE, camera: { pos: [0, 1.2, 3.4], target: [0, 0.95, 0] }, moves: MOVES, yaws: YAWS },
  close: { dir: join(CACHE, "close"), camera: { pos: [0, 1.4, 2.1], target: [0, 1.25, 0] },
    moves: ["walk", "jacks", "squat", "wave", "dance", "jump", "kneelOne", "crouch", "punch", "clap"], yaws: [0, 45] },
};

async function detect() {
  const require = createRequire(import.meta.url);
  let playwright;
  try {
    playwright = require("playwright");
  } catch {
    playwright = require("/opt/node-tools/node_modules/playwright");
  }
  const { startServer } = await import("./serve.mjs");
  const setName = SETS[process.argv[3]] ? process.argv[3] : "far";
  const set = SETS[setName];
  const only = process.argv[setName === process.argv[3] ? 4 : 3]?.split(",");
  mkdirSync(set.dir, { recursive: true });
  const server = await startServer(0);
  const browser = await playwright.chromium.launch({ args: ["--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const page = await browser.newPage();
  page.on("pageerror", (e) => console.error(String(e)));
  await page.goto(`http://localhost:${server.address().port}/`);
  for (const move of set.moves) {
    for (const yaw of set.yaws) {
      const name = `${move}_${yaw}`;
      if (only && !only.some((o) => name.startsWith(o))) continue;
      if (existsSync(join(set.dir, `${name}.json`)) && !only) continue;
      const t0 = Date.now();
      const data = await page.evaluate(async ({ move, yaw, FRAMES, camera }) => {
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
        // A phone's main camera: ~66° across the long side (full body: at chest height, 3.4 m away).
        const cam = studio.camera;
        cam.fov = (2 * Math.atan(Math.tan((33 * Math.PI) / 180) * (H / W)) * 180) / Math.PI;
        cam.aspect = W / H;
        cam.position.set(...camera.pos);
        cam.lookAt(...camera.target);
        cam.updateProjectionMatrix();
        const det = await createDetector("full");
        const frames = [];
        for (let f = 0; f < n; f++) {
          studio.renderFrame(f);
          frames.push((await det.detectFrame(studio.canvas, (f * 1000) / clip.fps)) || { world: null, image: null, vis: null });
        }
        det.close();
        studio.dispose();
        return { fps: clip.fps, aspect: W / H, frames, truth, camera };
      }, { move, yaw, FRAMES, camera: set.camera });
      writeFileSync(join(set.dir, `${name}.json`), JSON.stringify(data));
      console.log(`${name}: ${data.frames.filter((f) => f.world).length}/${data.frames.length} detected, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
    }
  }
  await browser.close();
  server.close();
}

export async function evaluate(variants, only = null, setName = "far") {
  const { solveTake } = await import("../web/js/motion/solver.js");
  const { forwardKinematics, BONE_INDEX: B } = await import("../web/js/motion/skeleton.js");
  const JOINTS = ["Spine2", "Head", "LeftArm", "LeftForeArm", "LeftHand", "RightArm", "RightForeArm", "RightHand",
    "LeftUpLeg", "LeftLeg", "LeftFoot", "RightUpLeg", "RightLeg", "RightFoot"].map((j) => B[j]);
  const LIMBS = [["LeftArm", "LeftForeArm"], ["LeftForeArm", "LeftHand"], ["RightArm", "RightForeArm"], ["RightForeArm", "RightHand"],
    ["LeftUpLeg", "LeftLeg"], ["LeftLeg", "LeftFoot"], ["RightUpLeg", "RightLeg"], ["RightLeg", "RightFoot"]].map(([a, b]) => [B[a], B[b]]);
  const LEGS = ["LeftLeg", "LeftFoot", "RightLeg", "RightFoot"].map((j) => B[j]);
  const HINGES = [["LeftArm", "LeftForeArm", "LeftHand"], ["RightArm", "RightForeArm", "RightHand"], ["LeftUpLeg", "LeftLeg", "LeftFoot"], ["RightUpLeg", "RightLeg", "RightFoot"]].map((h) => h.map((j) => B[j]));
  const sub = (a, b) => a.map((v, i) => v - b[i]);
  const norm = (a) => Math.hypot(...a);
  const ang = (a, b) => Math.acos(Math.max(-1, Math.min(1, a.reduce((s, v, i) => s + v * b[i], 0) / (norm(a) * norm(b)))));
  const { qfromAxisAngle, qmul } = await import("../web/js/motion/math.js");
  const dir = SETS[setName].dir;
  if (!existsSync(dir)) return {};
  const files = readdirSync(dir).filter((f) => f.endsWith(".json") && (!only || only.some((o) => f.startsWith(o)))).sort();
  const rows = {};
  for (const file of files) {
    const data = JSON.parse(readFileSync(join(dir, file), "utf8"));
    // The virtual camera looks slightly down: the detector sees the body in the camera's frame,
    // so the truth is tilted the same way before comparing.
    const { pos, target } = data.camera || SETS.far.camera;
    const tilt = qfromAxisAngle([1, 0, 0], Math.atan2(pos[1] - target[1], pos[2] - target[2]));
    data.truth.local = data.truth.local.map((q) => [qmul(tilt, q[0]), ...q.slice(1)]);
    const name = file.replace(".json", "");
    if (!data.frames.some((f) => f.world)) {
      console.log(`${name}: nobody detected, skipped`);
      continue;
    }
    rows[name] = {};
    for (const [label, opts] of Object.entries(variants)) {
      const clip = solveTake({ fps: data.fps, aspect: data.aspect, frames: data.frames }, { smoothing: 0.5, ...opts });
      let mpjpe = 0, depth = 0, limb = 0, bend = 0, legs = 0, jit = 0, cnt = 0, jcnt = 0;
      const A = [], T = [];
      for (let f = 0; f < clip.frameCount; f++) {
        const a = forwardKinematics(clip.local[f], [0, 0, 0]).pos;
        const t = forwardKinematics(data.truth.local[f], [0, 0, 0]).pos;
        A.push(a);
        T.push(t);
        for (const j of JOINTS) {
          mpjpe += norm(sub(a[j], t[j])) / JOINTS.length;
          depth += Math.abs(a[j][2] - t[j][2]) / JOINTS.length;
        }
        for (const j of LEGS) legs += norm(sub(a[j], t[j])) / LEGS.length;
        if (f >= 2) {
          for (const j of JOINTS) {
            const acc = (P) => P[f][j].map((v, i) => v - 2 * P[f - 1][j][i] + P[f - 2][j][i]);
            jit += norm(sub(acc(A), acc(T))) / JOINTS.length;
          }
          jcnt++;
        }
        for (const [p, c] of LIMBS) limb += ang(sub(a[c], a[p]), sub(t[c], t[p])) / LIMBS.length;
        for (const [p, m, c] of HINGES) {
          bend += Math.abs(ang(sub(a[m], a[p]), sub(a[c], a[m])) - ang(sub(t[m], t[p]), sub(t[c], t[m]))) / HINGES.length;
        }
        cnt++;
      }
      const deg = 180 / Math.PI;
      rows[name][label] = { mpjpe: (100 * mpjpe) / cnt, depth: (100 * depth) / cnt, limb: (deg * limb) / cnt, bend: (deg * bend) / cnt,
        legs: (100 * legs) / cnt, jit: (1000 * jit) / Math.max(1, jcnt) };
    }
  }
  return rows;
}

export function print(rows, variants, title = "") {
  const labels = Object.keys(variants);
  const names = Object.keys(rows);
  if (!names.length) return;
  const pad = (s, w) => String(s).padStart(w);
  const W = 40;
  if (title) console.log(`\n${title}`);
  console.log(pad("case", 14) + labels.map((l) => pad(`${l}: mpjpe/depth  limb/bend  legs  jit`, W)).join(""));
  const tot = Object.fromEntries(labels.map((l) => [l, { mpjpe: 0, depth: 0, limb: 0, bend: 0, legs: 0, jit: 0 }]));
  const cell = (r, d) => pad(`${r.mpjpe.toFixed(d)}/${r.depth.toFixed(d)}  ${r.limb.toFixed(d)}/${r.bend.toFixed(d)}  ${r.legs.toFixed(d)}  ${r.jit.toFixed(d)}`, W);
  for (const name of names) {
    console.log(pad(name, 14) + labels.map((l) => {
      const r = rows[name][l];
      for (const k in r) tot[l][k] += r[k] / names.length;
      return cell(r, 1);
    }).join(""));
  }
  console.log(pad("MEAN", 14) + labels.map((l) => cell(tot[l], 2)).join(""));
  return tot;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  if (process.argv[2] === "detect") await detect();
  else {
    // "before" = the previous solver: the detector's own depth, no upside-down rejection.
    // "guess" = the editor's "Guess them": parts out of the picture follow the detector's guess.
    const variants = { before: { depth: false, rejectFlips: false }, now: {}, guess: { visibleOnly: false } };
    print(await evaluate(variants), variants, "Full body, 3.4 m (cm, °, mm/frame²)");
    print(await evaluate(variants, null, "close"), variants, "Close-up, legs out of the picture");
  }
}
