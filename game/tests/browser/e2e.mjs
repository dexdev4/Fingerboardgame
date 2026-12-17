// End-to-end test of the game in headless Chromium (Playwright, software WebGL), driving the real
// app through its buttons, the keyboard and touch: the title, the cast gallery (next/previous,
// turntable drag, every move button, zoom, game size), the stroll (walk, run, the followers in
// the bible's formation and in his gait, jump, the ends of the lane), Android back/pause/resume,
// a lost WebGL context, a 844×390 touch
// run, input that must not leak between screens (keys, taps on a screen fading out, Space on a
// focused button, a jump buffered while landing), the draw-call/triangle budget from
// game/docs/ARCHITECTURE.md on both quality tiers (on the high tier also on a frame that redraws
// the shadow map, so its shadow pass counts), and the hero's flame test from the character
// bible (the light in his ribs shows, as at least 5 lit pixels, in at least 80% of walk frames in
// pure profile at 64 px/m).
//
//   npm run game:test:browser            SHOTS=dir to save screenshots of every screen
//
// The cast's models are game/web/assets/characters/<key>.glb. With all three on disk no 404 and
// no "stands in" warning may occur; the shadows must be Stook's blob, none for Pomp and
// Woolgather's planar shadow from his proxy. If a model is missing (a fresh checkout before a
// bake), the test puppet stands in: the 404s for exactly those files and the fallback warning
// are then expected, and reported. Any other console error fails the run.

import { createRequire } from "node:module";
import { existsSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "../../../tools/serve.mjs";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch {
  playwright = require("/opt/node-tools/node_modules/playwright"); // the cloud dev container's copy
}

const WEB = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "web");
const BUDGET = { calls: 120, triangles: 150000 }; // ARCHITECTURE.md, "Performance budget"
const CAST_KEYS = ["stook", "pomp", "woolgather"];
const SHADOWS = { stook: "blob", pomp: "none", woolgather: "planar" }; // dress.shadowKind + troupe
const MISSING = CAST_KEYS.filter((k) => !existsSync(join(WEB, "assets", "characters", `${k}.glb`)));
const SHOTS = process.env.SHOTS || null;
if (SHOTS) mkdirSync(SHOTS, { recursive: true });

let failures = 0;
const expect = (ok, what) => {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${what}`);
  if (!ok) failures++;
  return ok;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Collect console errors and page errors; a 404 for a cast model that is not on disk is expected. */
function watch(page, label) {
  const log = { errors: [], expected404: new Set(), fallbackWarnings: 0 };
  page.on("pageerror", (e) => log.errors.push(`${label}: ${e.message}`));
  page.on("console", (m) => {
    if (m.type() === "warning" && /stands in/.test(m.text())) log.fallbackWarnings++;
    if (m.type() !== "error") return;
    const url = m.location()?.url || "";
    const missing = MISSING.find((k) => url.endsWith(`/assets/characters/${k}.glb`));
    if (missing && /404/.test(m.text())) log.expected404.add(missing);
    else log.errors.push(`${label}: ${m.text()} ${url}`);
  });
  return log;
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

const debug = (page) => page.evaluate(() => window.game.debug());

async function waitScreen(page, name, timeout = 60000) {
  await page.waitForSelector(`body[data-screen="${name}"][data-ready="1"]`, { timeout });
}

/** Wait until the gallery's chosen character stands centre stage (the turntable works then). */
async function settled(page, timeout = 30000) {
  await page.waitForSelector('body[data-screen="cast"][data-arrived="1"]', { timeout });
}

/** Poll fn(debug) until it is true (returns the last debug snapshot), or time out. */
async function until(page, fn, timeout = 8000, every = 100) {
  const end = Date.now() + timeout;
  let d;
  while (Date.now() < end) {
    d = await debug(page);
    if (fn(d)) return { ok: true, d };
    await sleep(every);
  }
  return { ok: false, d };
}

function checkBudget(d, where) {
  expect(d.calls > 0 && d.calls <= BUDGET.calls && d.triangles <= BUDGET.triangles, `${where}: ${d.calls} draw calls, ${(d.triangles / 1000).toFixed(1)}k triangles (budget ${BUDGET.calls} / ${BUDGET.triangles / 1000}k, ${d.tier} tier)`);
}

/**
 * A one-finger drag or a two-finger pinch on the page, as real touch events (CDP). Each event
 * carries its own time stamp, stepMs apart: the software renderer is slow to take events in,
 * and the app reads gesture speeds from the time stamps, as a phone would deliver them.
 */
async function touchPath(cdp, paths, steps = 10, stepMs = 30, holdMs = stepMs / 2) {
  const at = (k) => paths.map((p, id) => ({ x: p[0][0] + ((p[1][0] - p[0][0]) * k) / steps, y: p[0][1] + ((p[1][1] - p[0][1]) * k) / steps, id }));
  const t0 = Date.now() / 1000;
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(0), timestamp: t0 });
  for (let k = 1; k <= steps; k++) await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(k), timestamp: t0 + (k * stepMs) / 1000 });
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [], timestamp: t0 + (steps * stepMs + holdMs) / 1000 });
}

/** A mouse drag with time-stamped events (CDP); the button is let go `holdMs` after the last move. */
async function mouseDrag(cdp, from, to, steps, stepMs, holdMs) {
  const t0 = Date.now() / 1000;
  const ev = (type, k, extra = {}) => cdp.send("Input.dispatchMouseEvent", { type, x: from[0] + ((to[0] - from[0]) * k) / steps, y: from[1] + ((to[1] - from[1]) * k) / steps, button: "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1, timestamp: t0 + (k * stepMs) / 1000, ...extra });
  await ev("mousePressed", 0);
  for (let k = 1; k <= steps; k++) await ev("mouseMoved", k);
  await ev("mouseReleased", steps, { timestamp: t0 + (steps * stepMs + holdMs) / 1000 });
}

async function touchHold(cdp, x, y, ms) {
  await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y, id: 0 }] });
  await sleep(ms);
  await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
}

async function centre(page, selector) {
  const b = await page.locator(selector).first().boundingBox();
  return [b.x + b.width / 2, b.y + b.height / 2];
}

async function desktop(browser, base) {
  console.log("\n== desktop 1280×600, mouse and keyboard ==");
  const page = await browser.newPage({ viewport: { width: 1280, height: 600 } });
  const log = watch(page, "desktop");
  const t0 = Date.now();
  await page.goto(`${base}/index.html`);
  await waitScreen(page, "title", 120000);
  console.log(`  title ready in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await sleep(1200);
  let d = await debug(page);
  expect(d.screen === "title", "the title screen comes up");
  expect(d.actors.length === 3 && d.actors.every((a) => a.visible), `three figures stand on the stage (${d.actors.map((a) => a.name).join(", ")})`);
  expect(d.actors.every((a) => a.clip === "idle"), "all three idle");
  const times = d.actors.map((a) => a.clipTime);
  expect(times.every((t, i) => times.every((u, j) => i === j || Math.abs(t - u) > 0.5)), `their idles are out of step (${times.map((t) => t.toFixed(1)).join(" / ")} s into the loop)`);
  expect(await page.locator(".title .logo").isVisible(), "the logo shows");
  expect((await page.locator(".version").textContent()).startsWith("v"), "a version label shows");
  checkBudget(d, "title");
  if (MISSING.length) expect(log.fallbackWarnings >= MISSING.length && d.actors.every((a) => a.fallback === MISSING.includes(a.key)), `missing models fall back to the test puppet with a warning (${MISSING.join(", ")})`);
  else {
    expect(log.fallbackWarnings === 0 && d.actors.every((a) => !a.fallback), "every sculpted model loads (no stand-in, no warning)");
    expect(d.actors.every((a) => a.shadow === SHADOWS[a.key]), `shadows: ${d.actors.map((a) => `${a.key} ${a.shadow}`).join(", ")}`);
  }
  expect((await page.evaluate(() => window.game.onBack())) === false, "back on the title returns false (the app closes)");
  await shot(page, "desktop_1_title");

  // ---- the cast gallery ----
  await page.getByRole("button", { name: "Meet the cast" }).click();
  await waitScreen(page, "cast");
  const nameOf = () => page.locator(".cast .name").textContent();
  const first = await nameOf();
  const forward = [first];
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Next character" }).click();
    await sleep(250);
    forward.push(await nameOf());
  }
  expect(new Set(forward.slice(0, 3)).size === 3 && forward[3] === first, `next cycles through all three: ${forward.join(" → ")}`);
  const backward = [await nameOf()];
  for (let i = 0; i < 3; i++) {
    await page.getByRole("button", { name: "Previous character" }).click();
    await sleep(250);
    backward.push(await nameOf());
  }
  expect(new Set(backward.slice(0, 3)).size === 3 && backward[3] === backward[0] && backward[1] === forward[2], `previous cycles back: ${backward.join(" → ")}`);
  await waitScreen(page, "cast");
  await sleep(600);
  await shot(page, "desktop_2_cast");

  // Turntable: drag across the open stage.
  const cdp = await page.context().newCDPSession(page);
  await settled(page);
  const yaw0 = Number(await page.evaluate(() => document.body.dataset.yaw));
  await mouseDrag(cdp, [300, 300], [520, 302], 12, 30, 200); // held still before letting go: no fling
  await sleep(300);
  const yaw1 = Number(await page.evaluate(() => document.body.dataset.yaw));
  expect(Math.abs(yaw1 - yaw0) > 40, `dragging turns the character (data-yaw ${yaw0}° → ${yaw1}°)`);
  await sleep(400);
  const yaw2 = Number(await page.evaluate(() => document.body.dataset.yaw));
  expect(yaw2 === yaw1, `a drag that stops before letting go stays put (${yaw2}°)`);
  // A fling keeps it turning for a moment, then it slows to a stop.
  await mouseDrag(cdp, [300, 300], [480, 300], 6, 12, 10);
  const yawA = Number(await page.evaluate(() => document.body.dataset.yaw));
  await sleep(400);
  const yawB = Number(await page.evaluate(() => document.body.dataset.yaw));
  expect(yawA !== yawB, `a fling spins on with inertia (${yawA}° → ${yawB}°)`);
  // (The software renderer can run the game at about 6 fps, where the clamped time step makes
  // game time run slower than the clock: poll for the stop instead of a fixed wait.)
  await sleep(2800);
  let yawC = Number(await page.evaluate(() => document.body.dataset.yaw)), rest = false;
  for (const end = Date.now() + 6000; !rest && Date.now() < end; ) {
    await sleep(400);
    const y = Number(await page.evaluate(() => document.body.dataset.yaw));
    rest = y === yawC;
    yawC = y;
  }
  expect(rest, `and comes to rest (${yawC}°)`);
  await shot(page, "desktop_3_turned");

  // Every move button plays through the animator.
  const MOVES = { Idle: ["idle"], Walk: ["walk"], Run: ["run"], Jump: ["jump", "fall", "land"], Cheer: ["cheer"], Signature: ["signature"], Sneak: ["sneak"] };
  for (const [label, clips] of Object.entries(MOVES)) {
    await page.locator(".cast .moves button", { hasText: new RegExp(`^${label}$`) }).click();
    const r = await until(page, (x) => clips.includes(x.gallery.clip), 3000);
    expect(r.ok, `"${label}" plays ${r.d.gallery.clip}`);
    if (label === "Jump") {
      const up = await until(page, (x) => x.actors.some((a) => a.y > 0.15), 3000, 40);
      const down = await until(page, (x) => x.actors.every((a) => a.y === 0 && a.mode === "ground"), 6000);
      expect(up.ok && down.ok, "the jump leaves the ground and lands again");
    }
    if (label === "Walk" || label === "Run") {
      await sleep(500);
      const dd = await debug(page);
      const a = dd.actors.find((x) => x.key === dd.gallery.key);
      expect(a.speed === 0 && Math.abs(a.z - 0.55) < 0.05, `${label.toLowerCase()} plays in place`);
    }
  }
  await shot(page, "desktop_4_moves");

  // Zoom from the whole figure to the face, then game size.
  const far = (await debug(page)).gallery.distance;
  await page.evaluate(() => {
    const s = document.querySelector(".cast .zoom input");
    s.value = "100";
    s.dispatchEvent(new Event("input"));
  });
  const zoomed = await until(page, (x) => x.gallery.distance < far * 0.5, 6000);
  expect(zoomed.ok, `the zoom slider brings the camera to the face (${far.toFixed(2)} m → ${zoomed.d.gallery.distance.toFixed(2)} m)`);
  await sleep(500);
  await shot(page, "desktop_5_face");
  await page.getByRole("button", { name: "Game size" }).click();
  const game = await until(page, (x) => x.gallery.gameSize && x.gallery.distance > 7.5, 8000);
  expect(game.ok && (await page.getByRole("button", { name: "Game size" }).getAttribute("aria-pressed")) === "true", `game size pulls back to the stroll's framing (${game.d.gallery.distance.toFixed(1)} m)`);
  expect(Math.abs(Math.abs(game.d.gallery.yaw) - 90) < 15, `and turns them side-on (${game.d.gallery.yaw.toFixed(0)}°)`);
  await shot(page, "desktop_6_game_size");
  checkBudget(game.d, "cast gallery, game size");
  await page.getByRole("button", { name: "Game size" }).click();
  const close = await until(page, (x) => !x.gallery.gameSize && x.gallery.distance < 5, 8000);
  expect(close.ok, "game size toggles back");
  checkBudget(close.d, "cast gallery");
  // Keyboard: the arrow keys change character too.
  const before = await nameOf();
  await page.keyboard.press("ArrowRight");
  await sleep(200);
  expect((await nameOf()) !== before, "the arrow keys change character");

  expect((await page.evaluate(() => window.game.onBack())) === true, "back from the gallery is handled");
  await waitScreen(page, "title");
  expect(true, "and returns to the title");

  // ---- the stroll ----
  await page.getByRole("button", { name: "Take a stroll" }).click();
  await waitScreen(page, "stroll");
  await sleep(500);
  d = await debug(page);
  const s0 = d.stroll;
  await shot(page, "desktop_7_stroll");
  // The bible's formation (section 4): Pomp leads 1.2 m ahead, Woolgather trails 1.5 m behind.
  const byKey = (x, key) => x.stroll.followers.find((f) => f.key === key);
  const formation = (x, slack) => {
    const hx = x.stroll.hero.x, f = x.stroll.hero.facing, p = byKey(x, "pomp"), w = byKey(x, "woolgather");
    return (!p || Math.abs((p.x - hx) * f - 1.2) <= slack) && (!w || Math.abs((w.x - hx) * f + 1.5) <= slack);
  };
  expect(formation(s0, 0.05) && s0.stroll.followers.every((f) => f.overlap < 0.05), `they start in formation (${s0.stroll.followers.map((f) => `${f.key} ${(f.x - s0.hero.x).toFixed(2)} m`).join(", ")})`);
  await page.keyboard.down("ArrowRight");
  // Until he breaks into a run, they walk with him: never a run beside a walking hero.
  let walkedWith = 0, ranBeside = "";
  const ran = await until(page, (x) => {
    if (x.stroll.hero.clip === "walk") {
      if (x.stroll.followers.some((f) => f.clip === "walk")) walkedWith++;
      const r = x.stroll.followers.find((f) => f.clip === "run");
      if (r) ranBeside = `${r.key} at ${x.stroll.hero.speed.toFixed(2)} m/s`;
    }
    return x.stroll.hero.clip === "run";
  }, 5000, 50);
  expect(walkedWith > 0 && !ranBeside, `while he walks they walk, not run (${walkedWith} samples${ranBeside ? `; ran: ${ranBeside}` : ""})`);
  await sleep(1500);
  const mid = await debug(page);
  await page.keyboard.up("ArrowRight");
  await shot(page, "desktop_8_stroll_running");
  expect(mid.stroll.hero.x - s0.hero.x > 2, `holding right moves the hero right (${s0.hero.x.toFixed(2)} → ${mid.stroll.hero.x.toFixed(2)} m)`);
  expect(ran.ok, "held long enough, he breaks into a run");
  expect(mid.stroll.followers.every((f, i) => f.x - s0.followers[i].x > 1), `the others follow (${mid.stroll.followers.map((f, i) => `${f.key} ${s0.followers[i].x.toFixed(1)} → ${f.x.toFixed(1)}`).join(", ")})`);
  expect(mid.stroll.followers.every((f) => f.clip === "run"), `and run when he runs (${mid.stroll.followers.map((f) => `${f.key} ${f.clip}`).join(", ")})`);
  const mp = byKey(mid, "pomp"), mw = byKey(mid, "woolgather");
  expect((!mp || mp.x > mid.stroll.hero.x + 0.5) && (!mw || mw.x < mid.stroll.hero.x - 1), `Pomp leads and Woolgather trails (${mid.stroll.followers.map((f) => `${f.key} ${(f.x - mid.stroll.hero.x).toFixed(2)} m`).join(", ")})`);
  const stop = await until(page, (x) => x.stroll.hero.speed === 0 && x.stroll.followers.every((f) => f.speed === 0), 12000);
  expect(stop.ok, "he slows to a stop when let go, and so do they");
  expect(stop.d.stroll.followers.every((f) => f.clip === "idle" || f.clip === "cheer"), "and they idle");
  const settled = await until(page, (x) => x.stroll.followers.every((f) => f.speed === 0 && f.overlap < 0.2) && formation(x, 0.1), 4000);
  expect(settled.ok, `at rest in formation, clear of him (${settled.d.stroll.followers.map((f) => `${f.key} ${(f.x - settled.d.stroll.hero.x).toFixed(2)} m, overlap ${f.overlap.toFixed(2)}`).join(", ")})`);
  // Turn round: a quick turn, then he walks left.
  const xr = stop.d.stroll.hero.x;
  await page.keyboard.down("ArrowLeft");
  await sleep(1300);
  await page.keyboard.up("ArrowLeft");
  d = await debug(page);
  expect(d.stroll.hero.x < xr - 0.3 && d.stroll.hero.facing === -1, `he turns round and walks left (${xr.toFixed(2)} → ${d.stroll.hero.x.toFixed(2)})`);
  // Jump: up and back down.
  await until(page, (x) => x.stroll.hero.speed === 0, 4000);
  await page.keyboard.press("Space");
  const air = await until(page, (x) => x.stroll.hero.y > 0.6, 3000, 30);
  await shot(page, "desktop_9_jump");
  const landed = await until(page, (x) => x.stroll.hero.y === 0 && x.stroll.hero.mode === "ground", 5000);
  expect(air.ok, `the jump goes up (${air.d.stroll.hero.y.toFixed(2)} m)`);
  expect(landed.ok, "and comes back to the ground");
  // The signature.
  await page.keyboard.press("KeyE");
  const sig = await until(page, (x) => x.stroll.hero.clip === "signature", 3000);
  expect(sig.ok, "E plays his signature move");
  // The ends of the lane.
  await page.evaluate(() => window.game.test.placeHero(11.5));
  await page.keyboard.down("ArrowRight");
  await sleep(3500);
  d = await debug(page);
  await page.keyboard.up("ArrowRight");
  expect(d.stroll.hero.x <= d.stroll.walk.maxX && d.stroll.hero.x > d.stroll.walk.maxX - 1.5, `he cannot leave the lane on the right (x ${d.stroll.hero.x.toFixed(2)} ≤ ${d.stroll.walk.maxX})`);
  await shot(page, "desktop_10_lane_end");
  await page.evaluate(() => window.game.test.placeHero(-11.5));
  await page.keyboard.down("ArrowLeft");
  await sleep(3500);
  d = await debug(page);
  await page.keyboard.up("ArrowLeft");
  expect(d.stroll.hero.x >= d.stroll.walk.minX && d.stroll.followers.every((f) => f.x >= d.stroll.walk.minX && f.x <= d.stroll.walk.maxX), `nor on the left, and nor can the others (x ${d.stroll.hero.x.toFixed(2)} ≥ ${d.stroll.walk.minX})`);
  checkBudget(d, "stroll");

  // ---- Android: pause, resume, back ----
  await page.evaluate(() => window.game.onPause());
  const f0 = (await debug(page)).frames;
  await sleep(500);
  const p = await debug(page);
  expect(p.paused && p.frames === f0, "onPause stops the loop");
  await page.evaluate(() => window.game.onResume());
  await sleep(500);
  expect((await debug(page)).frames > f0, "onResume starts it again");
  expect((await page.evaluate(() => window.game.onBack())) === true, "back from the stroll is handled");
  await waitScreen(page, "title");
  expect((await page.evaluate(() => window.game.onBack())) === false, "and on the title it returns false again");

  // ---- a lost WebGL context ----
  await page.evaluate(() => window.game.test.loseContext());
  await page.waitForSelector("body[data-notice]", { timeout: 5000 }).catch(() => {});
  expect(await page.locator("#notice").isVisible(), "a lost picture shows a friendly notice");
  await shot(page, "desktop_11_context_lost");
  await page.evaluate(() => window.game.test.restoreContext());
  const back = await until(page, (x) => !x.lost && !x.paused, 8000);
  const fr = back.d.frames;
  await sleep(800);
  d = await debug(page);
  expect(back.ok && !(await page.locator("#notice").isVisible()) && d.frames > fr && d.calls > 0, "and the stage comes back when the context is restored");
  await shot(page, "desktop_12_restored");

  await page.close();
  return log;
}

async function phone(browser, base) {
  console.log("\n== phone 844×390 at 3× , touch ==");
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  const log = watch(page, "phone");
  await page.goto(`${base}/index.html`);
  await waitScreen(page, "title", 120000);
  await sleep(800);
  let d = await debug(page);
  expect(d.pixelRatio <= 2, `the pixel ratio is capped at 2 on a 3× screen (${d.pixelRatio})`);
  expect(d.actors.length === 3, "three figures on the title");
  await shot(page, "phone_1_title");
  await page.getByRole("button", { name: "Meet the cast" }).tap();
  await waitScreen(page, "cast");
  const n0 = await page.locator(".cast .name").textContent();
  await page.getByRole("button", { name: "Next character" }).tap();
  await sleep(300);
  const n1 = await page.locator(".cast .name").textContent();
  expect(n1 !== n0, `tapping next changes character (${n0} → ${n1})`);
  await waitScreen(page, "cast");
  // Swipe across the card: back to the first.
  const card = await page.locator(".cast .panel").boundingBox();
  await touchPath(cdp, [[[card.x + card.width * 0.2, card.y + 60], [card.x + card.width * 0.85, card.y + 66]]], 5, 25);
  await sleep(300);
  expect((await page.locator(".cast .name").textContent()) === n0, "a swipe across the card goes back");
  await settled(page);
  const yaw0 = Number(await page.evaluate(() => document.body.dataset.yaw));
  // Held still before letting go, so no fling: 220 px to the right should turn ~139° (wrapped).
  await touchPath(cdp, [[[200, 200], [420, 205]]], 12, 30, 200);
  await sleep(300);
  const yaw1 = Number(await page.evaluate(() => document.body.dataset.yaw));
  const turned = ((yaw1 - yaw0 + 540) % 360) - 180;
  expect(turned > 60, `a finger drag to the right turns the character (${yaw0}° → ${yaw1}°)`);
  await touchPath(cdp, [[[250, 190], [180, 160]], [[300, 210], [380, 250]]], 10, 30);
  await sleep(300);
  d = await debug(page);
  expect(d.gallery.zoom > 0.15, `pinching zooms in (zoom ${d.gallery.zoom.toFixed(2)})`);
  await page.locator(".cast .moves button", { hasText: /^Cheer$/ }).tap();
  expect((await until(page, (x) => x.gallery.clip === "cheer", 3000)).ok, "tapping Cheer plays it");
  await sleep(600);
  await shot(page, "phone_2_cast");
  await page.getByRole("button", { name: "Back" }).first().tap();
  await waitScreen(page, "title");
  expect(true, "the on-screen back button returns to the title");

  await page.getByRole("button", { name: "Take a stroll" }).tap();
  await waitScreen(page, "stroll");
  await sleep(400);
  const s0 = (await debug(page)).stroll;
  const [rx, ry] = await centre(page, ".stroll .ctl[aria-label='Walk right']");
  await touchHold(cdp, rx, ry, 2200);
  d = await debug(page);
  expect(d.stroll.hero.x - s0.hero.x > 1.5, `holding the right pad walks him right (${s0.hero.x.toFixed(2)} → ${d.stroll.hero.x.toFixed(2)} m)`);
  expect(d.stroll.followers.every((f, i) => f.x > s0.followers[i].x + 0.5), "and the others follow");
  await until(page, (x) => x.stroll.hero.speed === 0, 5000);
  const [jx, jy] = await centre(page, ".stroll .ctl.jump");
  await touchHold(cdp, jx, jy, 60);
  const air = await until(page, (x) => x.stroll.hero.y > 0.4, 3000, 30);
  const landed = await until(page, (x) => x.stroll.hero.y === 0 && x.stroll.hero.mode === "ground", 5000);
  expect(air.ok && landed.ok, "the jump button jumps, and he lands");
  await shot(page, "phone_3_stroll");
  const [rbx, rby] = await centre(page, ".stroll .ctl.run");
  await touchHold(cdp, rbx, rby, 60);
  expect((await debug(page)).stroll.run, "the Run toggle switches on");
  checkBudget(await debug(page), "phone stroll");
  expect((await page.evaluate(() => window.game.onBack())) === true, "back from the stroll is handled");
  await waitScreen(page, "title");
  await context.close();
  return log;
}

/**
 * Input that must not leak from one screen to the next, and the jump and Run controls' edge
 * cases (each was a bug once): a key pressed on the title, a tap on a screen that is fading out,
 * Space on a focused button, Space after clicking Run, a jump pressed while landing.
 */
async function edges(browser, base) {
  console.log("\n== screen changes and input edge cases ==");
  const page = await browser.newPage({ viewport: { width: 1280, height: 600 } });
  const log = watch(page, "edges");
  await page.goto(`${base}/index.html`);
  await waitScreen(page, "title", 120000);
  /** The highest the hero gets over `ms` (polled every 50 ms). */
  const peak = async (ms) => {
    let y = 0;
    for (const end = Date.now() + ms; Date.now() < end; await sleep(50)) {
      const d = await debug(page);
      if (d.screen === "stroll") y = Math.max(y, d.stroll.hero.y);
    }
    return y;
  };

  // A key pressed on the title (where nothing reads it) is not taken by the gallery.
  await page.keyboard.press("ArrowLeft");
  await sleep(200);
  await page.getByRole("button", { name: "Meet the cast" }).click();
  await waitScreen(page, "cast");
  await sleep(600);
  expect((await debug(page)).gallery.sel === 0, "an arrow key pressed on the title does not change the gallery's character");

  // A tap on the gallery's "next" while the gallery fades out does nothing on the title.
  await settled(page);
  const back = await centre(page, ".cast .back");
  const next = await centre(page, ".cast .nav.next");
  await page.mouse.click(...back);
  await page.mouse.click(...next);
  await waitScreen(page, "title");
  await sleep(800);
  let d = await debug(page);
  expect(d.screen === "title" && d.gallery.sel === 0, `a tap on the outgoing gallery is ignored (screen ${d.screen}, character ${d.gallery.sel})`);

  // Space on the focused "Take a stroll" button opens the stroll and does not also jump.
  await page.getByRole("button", { name: "Take a stroll" }).focus();
  await page.keyboard.press("Space");
  await waitScreen(page, "stroll");
  expect((await peak(1200)) === 0, "Space on a focused button opens the stroll without a jump");

  // Space after clicking Run jumps and leaves Run alone (the button does not keep the key).
  await page.locator(".stroll .ctl.run").click();
  const run0 = (await debug(page)).stroll.run;
  await page.keyboard.press("Space");
  const jumped = await until(page, (x) => x.stroll.hero.y > 0.3, 3000, 30);
  expect(run0 && jumped.ok && jumped.d.stroll.run, `after clicking Run, Space jumps and Run stays on (run ${jumped.d.stroll.run})`);
  await page.locator(".stroll .ctl.run").click();
  expect(!(await debug(page)).stroll.run, "a second click turns Run off");

  // A jump pressed while landing is kept and happens as soon as he can.
  await until(page, (x) => x.stroll.hero.mode === "ground", 5000);
  await page.keyboard.press("Space");
  const landing = await until(page, (x) => x.stroll.hero.mode === "landing", 5000, 15);
  await page.keyboard.press("Space");
  const again = await until(page, (x) => x.stroll.hero.mode === "windup" || x.stroll.hero.mode === "air", 1500, 30);
  expect(landing.ok && again.ok, "a jump pressed while landing is buffered");
  await until(page, (x) => x.stroll.hero.mode === "ground", 5000);

  // A tap on the stroll's Jump button while it fades out is not saved for the next stroll.
  const backS = await centre(page, ".stroll .back");
  const jump = await centre(page, ".stroll .ctl.jump");
  await page.mouse.click(...backS);
  await page.mouse.click(...jump);
  await waitScreen(page, "title");
  await sleep(500);
  await page.evaluate(() => window.game.test.go("stroll"));
  await waitScreen(page, "stroll");
  expect((await peak(1200)) === 0, "a tap on the outgoing stroll's Jump does not jump in the next stroll");

  await page.close();
  return log;
}

async function budget(browser, base) {
  console.log("\n== quality=high (shadow map): the budget on every screen ==");
  const page = await browser.newPage({ viewport: { width: 1280, height: 600 } });
  const log = watch(page, "high");
  for (const [screen, extra] of [["title", ""], ["cast", "&c=2"], ["stroll", ""]]) {
    await page.goto(`${base}/index.html?quality=high&screen=${screen}${extra}`);
    await waitScreen(page, screen, 120000);
    await sleep(1500);
    const d = await debug(page);
    expect(d.tier === "high", `${screen}: high tier forced by ?quality=high`);
    checkBudget(d, screen);
    // The budget includes the shadow pass, which only the frames that redraw the shadow map draw:
    // redraw it and check that frame (in the stroll also where the lane's middle is in view).
    for (const x of screen === "stroll" ? [null, 0] : [null]) {
      if (x !== null) {
        await page.evaluate((x) => window.game.test.placeHero(x), x);
        await sleep(500);
      }
      const n = (await debug(page)).redraw.frames;
      await page.evaluate(() => window.game.test.redrawShadows());
      const r = await until(page, (e) => e.redraw.frames > n);
      expect(r.ok, `${screen}: the shadow map was redrawn on request`);
      checkBudget({ ...r.d.redraw, tier: r.d.tier }, `${screen}${x === null ? "" : ` at x ${x}`}, a frame that redraws the shadow map`);
    }
    await shot(page, `high_${screen}`);
  }
  await page.goto(`${base}/index.html?quality=low&still=1&screen=cast&c=1`);
  await waitScreen(page, "cast", 120000);
  const d = await debug(page);
  expect(d.tier === "low" && d.gallery.key === "pomp", "?quality=low and ?c=1 are honoured");
  await page.close();
  return log;
}

/**
 * The bible's acceptance test for the hero's light: walking in pure profile at 64 px/m, the flame
 * or the cage it lights shows in at least 80% of the walk cycle's frames. The anim-test page draws
 * 16 frames of the walk with &glow=1 (no lights, no rim, no eye pips: only the light inside and
 * what it lights stay bright), and a frame counts when at least FLAME_PIXELS of its pixels are lit
 * (a channel >= FLAME_LIT): a flame, not one stray bright texel.
 */
const FLAME_LIT = 96, FLAME_PIXELS = 5;
async function flame(browser, base) {
  console.log("\n== the hero's flame in profile (64 px/m) ==");
  const page = await browser.newPage({ viewport: { width: 1280, height: 160 }, deviceScaleFactor: 1 });
  const log = watch(page, "flame");
  if (MISSING.includes("stook")) {
    console.log("  skipped: stook.glb is not baked yet");
    await page.close();
    return log;
  }
  const frames = 16;
  await page.goto(`${base}/anim-test.html?c=stook&clip=walk&view=side&ppm=64&glow=1&frames=${frames}`);
  await page.waitForSelector('body[data-ready="1"]', { timeout: 120000 });
  // Per frame: how many pixels are lit.
  const lit = await page.evaluate(([n, level]) => {
    const src = document.querySelector("canvas"), c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    const g = c.getContext("2d");
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, w = Math.floor(c.width / n), out = [];
    for (let k = 0; k < n; k++) {
      let count = 0;
      for (let y = 0; y < c.height; y++)
        for (let x = k * w; x < (k + 1) * w; x++) {
          const i = (y * c.width + x) * 4;
          if (Math.max(d[i], d[i + 1], d[i + 2]) >= level) count++;
        }
      out.push(count);
    }
    return out;
  }, [frames, FLAME_LIT]);
  await shot(page, "flame_profile");
  const shown = lit.filter((p) => p >= FLAME_PIXELS).length;
  expect(
    shown >= Math.ceil(0.8 * frames),
    `the flame shows (${FLAME_PIXELS}+ pixels at ${FLAME_LIT}+) in ${shown} of ${frames} walk frames in profile (bible: 80%); lit pixels per frame ${lit.join(" ")}`,
  );
  await page.close();
  return log;
}

async function main() {
  const server = await startServer(0, WEB);
  const base = `http://localhost:${server.address().port}`;
  const browser = await playwright.chromium.launch({ args: ["--use-gl=angle", "--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"] });
  const logs = [];
  try {
    logs.push(await desktop(browser, base));
    logs.push(await phone(browser, base));
    logs.push(await edges(browser, base));
    logs.push(await budget(browser, base));
    logs.push(await flame(browser, base));
  } finally {
    await browser.close();
    server.close();
  }
  console.log("\n== console ==");
  const errors = logs.flatMap((l) => l.errors);
  const missing = new Set(logs.flatMap((l) => [...l.expected404]));
  if (missing.size) console.log(`  note: models not baked yet, the test puppet stood in (expected 404s): ${[...missing].join(", ")}`);
  if (errors.length) console.log("  errors:\n   " + errors.slice(0, 12).join("\n   "));
  expect(errors.length === 0, "no console errors anywhere");
  console.log(`\n${failures} failure(s)`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
