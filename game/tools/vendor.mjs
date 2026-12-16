// Copies three.js (and the glTF loader it needs) into game/web/vendor/, which is never
// committed. Run with `npm run game:vendor` after `npm install`.

import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const nm = join(root, "node_modules", "three");
const out = join(root, "game", "web", "vendor", "three");

const COPIES = [
  ["build/three.module.js", "three.module.js"],
  ["build/three.core.js", "three.core.js"],
  ["examples/jsm/loaders/GLTFLoader.js", "addons/loaders/GLTFLoader.js"],
  ["examples/jsm/utils/BufferGeometryUtils.js", "addons/utils/BufferGeometryUtils.js"],
  ["examples/jsm/utils/SkeletonUtils.js", "addons/utils/SkeletonUtils.js"],
];

for (const [from, to] of COPIES) {
  const src = join(nm, from);
  if (!existsSync(src)) throw new Error(`Missing ${src}: run npm install first.`);
  const dst = join(out, to);
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
}
console.log(`three.js copied to ${out}`);
