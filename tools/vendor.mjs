// Copies the third-party runtime files the app needs into web/vendor/ and downloads the
// MediaPipe pose models (pinned versions, checked by SHA-256). Run with `npm run vendor`
// after `npm install`. web/vendor/ is never committed.
//
//   web/vendor/three/            three.js (3D preview) + OrbitControls
//   web/vendor/mediapipe/        MediaPipe Tasks Vision (JS + WebAssembly)
//   web/vendor/models/           pose_landmarker_full.task, pose_landmarker_heavy.task

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const nm = join(root, "node_modules");
const out = join(root, "web", "vendor");

const COPIES = [
  ["three/build/three.module.js", "three/three.module.js"],
  ["three/build/three.core.js", "three/three.core.js"],
  ["three/examples/jsm/controls/OrbitControls.js", "three/OrbitControls.js"],
  ["@mediapipe/tasks-vision/vision_bundle.mjs", "mediapipe/vision_bundle.mjs"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_internal.js", "mediapipe/wasm/vision_wasm_internal.js"],
  ["@mediapipe/tasks-vision/wasm/vision_wasm_internal.wasm", "mediapipe/wasm/vision_wasm_internal.wasm"],
];

// Pose models (float16, version 1), from Google's MediaPipe model storage.
const MODELS = {
  "pose_landmarker_full.task": {
    url: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_full/float16/1/pose_landmarker_full.task",
    sha256: "5134a3aad27a58b93da0088d431f366da362b44e3ccfbe3462b3827a839011b1",
  },
  "pose_landmarker_heavy.task": {
    url: "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_heavy/float16/1/pose_landmarker_heavy.task",
    sha256: "64437af838a65d18e5ba7a0d39b465540069bc8aae8308de3e318aad31fcbc7b",
  },
};

function sha256(path) {
  return createHash("sha256").update(readFileSync(path)).digest("hex");
}

for (const [from, to] of COPIES) {
  const src = join(nm, from);
  if (!existsSync(src)) throw new Error(`Missing ${src}: run npm install first.`);
  const dst = join(out, to);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}

mkdirSync(join(out, "models"), { recursive: true });
for (const [name, { url, sha256: want }] of Object.entries(MODELS)) {
  const dst = join(out, "models", name);
  if (!existsSync(dst) || sha256(dst) !== want) {
    console.log(`Downloading ${name} ...`);
    // curl honours the HTTPS proxy settings; Node's fetch does not.
    execFileSync("curl", ["-sSfL", "-o", dst, url], { stdio: "inherit" });
  }
  const got = sha256(dst);
  if (got !== want) throw new Error(`${name}: checksum ${got} does not match ${want}`);
}
console.log("Vendor files ready in web/vendor/");
