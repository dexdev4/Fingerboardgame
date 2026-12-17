// Screenshot a contact sheet of a character (the preview page in headless Chromium).
//
//   node game/tools/shot.mjs <key[,key2...]> [--out file.png] [--draft] [--clay] [--sil] [--studio]
//        [--tiles front:bind,q:t,...] [--cols 4] [--zoom head|upper|lower|full] [--size 1600x1000] [--gap 0.2]
//        [--patches 3] (earned patch slots shown, a bit mask) [--bounce 1] (the inner light's strength)
//
// Default sheet: front, three-quarter, side and back in the sculpting pose, then four test poses
// (the character's own stance "rest" from the front and the side, stride, crouch).
// Views: front q qL side (facing right, as in the game) sideL back backq top.
// Poses: bind t down rest (info.posture over down) stride reach crouch twist extras extras2.

import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../../tools/serve.mjs";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch {
  playwright = require("/opt/node-tools/node_modules/playwright"); // the cloud dev container's copy
}
const { chromium } = playwright;

const args = process.argv.slice(2);
const keys = args.find((a) => !a.startsWith("--")) || "dummy";
const opt = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i < 0 ? fallback : args[i + 1];
};
const flag = (name) => args.includes("--" + name);
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "web");
const [w, h] = opt("size", "1600x1000").split("x").map(Number);
const out = resolve(opt("out", `${keys.replace(/,/g, "_")}.png`));
const qs = new URLSearchParams({ c: keys });
for (const k of ["tiles", "cols", "zoom", "gap", "patches", "bounce"]) if (opt(k)) qs.set(k, opt(k));
for (const k of ["draft", "clay", "sil", "studio"]) if (flag(k)) qs.set(k, "1");

const server = await startServer(0, root);
const port = server.address().port;
const browser = await chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: w, height: h } });
  const problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(`http://localhost:${port}/preview.html?${qs}`);
  await page.waitForSelector("body[data-ready]", { timeout: 120000 }).catch(() => problems.push("the preview never finished loading"));
  await page.screenshot({ path: out });
  for (const p of problems) console.log("problem:", p);
  console.log(`${out}  (${await page.evaluate(() => document.body.dataset.triangles)} triangles)`);
  if (problems.length) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
