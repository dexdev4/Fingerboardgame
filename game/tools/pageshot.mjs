// Screenshot any page of the game in headless Chromium (software WebGL).
//
//   node game/tools/pageshot.mjs "index.html?screen=cast&c=1" --out shot.png [--size 1280x600]
//        [--wait "body[data-ready]"] [--delay 500] [--eval "window.game.debug()"] [--mobile] [--dpr 2.6]
//
// --mobile emulates a touch phone; --dpr sets the device pixel ratio (the app caps its own at 2).
//
// Prints console errors and page errors (exit code 1 if there were any) and the value of --eval.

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

const args = process.argv.slice(2);
const page_ = args.find((a) => !a.startsWith("--")) || "index.html";
const opt = (name, fallback) => {
  const i = args.indexOf("--" + name);
  return i < 0 ? fallback : args[i + 1];
};
const [w, h] = opt("size", "1280x600").split("x").map(Number);
const out = resolve(opt("out", "page.png"));
const root = join(dirname(fileURLToPath(import.meta.url)), "..", "web");

const server = await startServer(0, root);
const browser = await playwright.chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
try {
  const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: Number(opt("dpr", 1)), hasTouch: args.includes("--mobile"), isMobile: args.includes("--mobile") });
  const problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));
  await page.goto(`http://localhost:${server.address().port}/${page_}`);
  await page.waitForSelector(opt("wait", "body[data-ready]"), { timeout: 120000 }).catch(() => problems.push("timed out waiting for " + opt("wait", "body[data-ready]")));
  await page.waitForTimeout(Number(opt("delay", 300)));
  if (opt("eval")) console.log("eval:", JSON.stringify(await page.evaluate(opt("eval"))));
  await page.screenshot({ path: out });
  for (const p of problems) console.log("problem:", p);
  console.log(out);
  if (problems.length) process.exitCode = 1;
} finally {
  await browser.close();
  server.close();
}
