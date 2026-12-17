// End-to-end test of the game in headless Chromium (Playwright, software WebGL), driving the real
// app through its buttons, the keyboard and touch: the title, the cast gallery (next/previous,
// turntable drag, every move button, zoom, game size), the stroll (walk, run, the followers in
// the bible's formation and in his gait, jump, the ends of the lane), Android back/pause/resume,
// a lost WebGL context, a 844×390 touch
// run, input that must not leak between screens (keys, taps on a screen fading out, Space on a
// focused button, a jump buffered while landing), the draw-call/triangle budget from
// game/docs/ARCHITECTURE.md on both quality tiers (on the high tier also on a frame that redraws
// the shadow map, so its shadow pass counts), the hero's flame test from the character bible
// (the light in his ribs shows in at least 80% of walk frames in pure profile at 64 px/m, at
// least 5 lit pixels a frame on average), and, on a 844×390 phone at 2.6× stepped on the game's
// own clock: the gallery's face shot (every head above the band at zoom 100, standing and through
// a jump; the band unbroken under the card), the stroll's formation while walking and running,
// the followers' gaits and cadences, a turn and a stop without overshooting, and the scarecrow's
// cross clear of every head where the party stops.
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
  expect(formation(d, 0.05) && s0.followers.every((f) => f.overlap < 0.05), `they start in formation (${s0.followers.map((f) => `${f.key} ${(f.x - s0.hero.x).toFixed(2)} m`).join(", ")})`);
  await page.keyboard.down("ArrowRight");
  // Until he breaks into a run, they walk with him: never a run beside a walking hero.
  let walkedWith = 0, ranBeside = "";
  const ran = await until(page, (x) => {
    if (x.stroll.hero.clip === "walk") {
      if (x.stroll.followers.some((f) => f.clip === "walk")) walkedWith++;
      const r = x.stroll.followers.find((f) => f.clip === "run" && !f.glides); // Pomp's glide is his walk's quicker gear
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
  const atRest = await until(page, (x) => x.stroll.followers.every((f) => f.speed === 0 && f.overlap < 0.2) && formation(x, 0.1), 4000);
  expect(atRest.ok, `at rest in formation, clear of him (${atRest.d.stroll.followers.map((f) => `${f.key} ${(f.x - atRest.d.stroll.hero.x).toFixed(2)} m, overlap ${f.overlap.toFixed(2)}`).join(", ")})`);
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
 * or the cage it lights shows (at least one lit pixel) in at least 80% of the walk cycle's frames.
 * The anim-test page draws 16 frames of the walk with &glow=1 (no lights, no rim, no eye pips:
 * only the light inside and what it lights stay bright); a pixel is lit when a channel is at
 * least FLAME_LIT. So that it is a flame and not a few stray bright texels, the cycle must also
 * average at least FLAME_PIXELS lit pixels a frame. Both margins are logged.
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
  // Per frame: how many pixels are lit, and the brightest channel.
  const lit = await page.evaluate(([n, level]) => {
    const src = document.querySelector("canvas"), c = document.createElement("canvas");
    c.width = src.width;
    c.height = src.height;
    const g = c.getContext("2d");
    g.drawImage(src, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, w = Math.floor(c.width / n), count = [], peak = [];
    for (let k = 0; k < n; k++) {
      let lit = 0, top = 0;
      for (let y = 0; y < c.height; y++)
        for (let x = k * w; x < (k + 1) * w; x++) {
          const i = (y * c.width + x) * 4, m = Math.max(d[i], d[i + 1], d[i + 2]);
          if (m >= level) lit++;
          top = Math.max(top, m);
        }
      count.push(lit);
      peak.push(top);
    }
    return { count, peak };
  }, [frames, FLAME_LIT]);
  await shot(page, "flame_profile");
  const shown = lit.count.filter((p) => p > 0).length, need = Math.ceil(0.8 * frames);
  const mean = lit.count.reduce((a, b) => a + b, 0) / frames;
  expect(shown >= need, `the flame shows (a pixel at ${FLAME_LIT}+) in ${shown} of ${frames} walk frames in profile (bible: 80%, ${need}; margin ${shown - need}); brightest per frame ${lit.peak.join(" ")}`);
  expect(mean >= FLAME_PIXELS, `and it is a flame: ${mean.toFixed(1)} lit pixels a frame on average (at least ${FLAME_PIXELS}; margin ${(mean / FLAME_PIXELS - 1) * 100 > 0 ? "+" : ""}${((mean / FLAME_PIXELS - 1) * 100).toFixed(0)}%); per frame ${lit.count.join(" ")}`);
  await page.close();
  return log;
}

/**
 * A phone-sized page (844×390 at 2.6×) on Playwright's fake clock: it loads in real time, then
 * the clock stops and `step(n)` runs n frames of 1/60 s, so movement is checked against the
 * game's own clock however slowly the software renderer draws.
 */
async function clockedPage(browser, base, query, screen) {
  const context = await browser.newContext({ viewport: { width: 844, height: 390 }, deviceScaleFactor: 2.6, isMobile: true, hasTouch: true });
  const page = await context.newPage();
  const log = watch(page, `clocked ${screen}`);
  await page.clock.install();
  await page.goto(`${base}/index.html?${query}`);
  await waitScreen(page, screen, 120000);
  await page.waitForTimeout(300);
  await page.clock.pauseAt(Date.now() + 2000);
  const step = async (n = 1) => {
    for (let i = 0; i < n; i++) await page.clock.runFor(1000 / 60);
  };
  return { context, page, log, step };
}

/** Screenshot a CSS-px rectangle and return its pixels' mean colour and largest distance (per channel) from `rgb`. */
async function pixels(page, [l, t, r, b], rgb) {
  const png = await page.screenshot({ clip: { x: l, y: t, width: r - l, height: b - t } });
  return page.evaluate(async ([src, rgb]) => {
    const img = new Image();
    img.src = `data:image/png;base64,${src}`;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.width;
    c.height = img.height;
    const g = c.getContext("2d");
    g.drawImage(img, 0, 0);
    const d = g.getImageData(0, 0, c.width, c.height).data, mean = [0, 0, 0];
    let far = 0;
    for (let i = 0; i < d.length; i += 4)
      for (let k = 0; k < 3; k++) {
        mean[k] += d[i + k] / (d.length / 4);
        far = Math.max(far, Math.abs(d[i + k] - rgb[k]));
      }
    return { mean: mean.map(Math.round), far };
  }, [png.toString("base64"), rgb]);
}

/** The bible's formation (section 4): each follower's place from the hero, along the way he faces (m). */
const PLACE = { pomp: 1.2, woolgather: -1.5 };
const placeError = (d, f) => (f.x - d.stroll.hero.x) * d.stroll.hero.facing - PLACE[f.key];
const NIGHT = [13, 10, 24]; // --night-solid, the band under the stage bar (game.css)

/**
 * On a phone, on the game's own clock: the gallery's face shot keeps each whole head above the
 * band at zoom 100 and through a jump; the band runs on under the card to the screen's corner;
 * the stroll keeps the formation while walking and running, the followers walk when he walks (or
 * Pomp glides) at their own cadence, a turn and a stop overshoot no place nor turn anyone round
 * twice, and the scarecrow's cross stays clear of every head where the party stops.
 */
async function clocked(browser, base) {
  console.log("\n== phone 844×390 at 2.6×, on the game's own clock: framing, formation, gaits ==");
  const logs = [];
  if (MISSING.length) {
    console.log("  skipped: the cast's models are not all baked yet");
    return { errors: [], expected404: new Set(), fallbackWarnings: 0 };
  }

  // ---- the gallery at zoom 100, each character standing and jumping ----
  for (let c = 0; c < CAST_KEYS.length; c++) {
    const { context, page, log, step } = await clockedPage(browser, base, `screen=cast&c=${c}`, "cast");
    logs.push(log);
    await step(10);
    await page.evaluate(() => {
      const s = document.querySelector(".cast .zoom input");
      s.value = "100";
      s.dispatchEvent(new Event("input"));
    });
    await step(200);
    const box = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const bar = r(".cast .stagebar"), card = r(".cast .panel");
      const ends = [...document.querySelectorAll(".cast .stagebar *")].map((e) => e.getBoundingClientRect().right);
      return { band: bar.top, barRight: Math.max(...ends), topBar: r(".cast .topbar").bottom, card: [card.left, card.top, card.right, card.bottom], W: innerWidth, H: innerHeight };
    });
    const framing = [box.topBar + 4, box.band - 10]; // gallery.js layout()
    let d = await debug(page);
    const key = d.gallery.key, i = d.actors.findIndex((a) => a.key === key);
    const head = () => page.evaluate((i) => window.game.test.headOnScreen(i), i);
    const chinOf = (h) => Math.max(h.low[1], h.front[1]);
    let h, chin = -Infinity, crown = Infinity;
    for (let k = 0; k < 8; k++) {
      await step(10);
      h = await head();
      chin = Math.max(chin, chinOf(h));
      crown = Math.min(crown, h.top[1]);
    }
    expect(d.gallery.zoom === 1 && chin < box.band - 4 && crown > box.topBar - 4, `${key} at zoom 100, idling: the whole head in the picture, chin or muzzle above the band (lowest chin ${chin.toFixed(0)} px, band ${box.band.toFixed(0)}; highest crown ${crown.toFixed(0)}, top bar ${box.topBar.toFixed(0)})`);
    await shot(page, `clocked_${key}_face`);
    if (c === 0) {
      // The band runs on under the card to the bottom and the right edge, and the stage above the card stays drawn.
      const [cl, ct, , cb] = box.card;
      // (The card's sketched frame overshoots its box by up to 10 px.)
      const gap = await pixels(page, [box.barRight + 4, box.band + 3, cl - 12, box.H - 1], NIGHT); // right of the slider
      const under = await pixels(page, [cl - 12, cb + 12, box.W, box.H - 1], NIGHT);
      const above = await pixels(page, [cl + 2, 2, box.W - 2, Math.max(6, ct - 2)], NIGHT);
      expect(cb < box.H - 20 && gap.far <= 6 && under.far <= 6, `the band runs on unbroken beside and under the card to the screen's corner (off ${gap.far} beside, ${under.far} under; ${(box.H - cb).toFixed(0)} px under the card)`);
      expect(above.far > 24, `and the stage above the card is still drawn (mean ${above.mean.join(",")})`);
    }
    // A jump at zoom 100: the eyes stay inside the framing (between the top bar and the band)
    // from the press to standing again; Woolgather has no eye bones: the middle of his head.
    await page.evaluate(() => [...document.querySelectorAll(".cast .moves button")].find((b) => b.textContent.trim() === "Jump").click());
    const worst = { eyesUp: Infinity, eyesDown: -Infinity, chin: -Infinity, crown: Infinity, height: 0 };
    let left = false;
    for (let k = 0; k < 60; k++) {
      await step(3);
      d = await debug(page);
      const a = d.actors[i];
      h = await head();
      const eyes = h.eyes.length ? h.eyes.map((e) => e[1]) : [(h.top[1] + chinOf(h)) / 2];
      worst.eyesUp = Math.min(worst.eyesUp, ...eyes);
      worst.eyesDown = Math.max(worst.eyesDown, ...eyes);
      worst.chin = Math.max(worst.chin, chinOf(h));
      worst.crown = Math.min(worst.crown, h.top[1]);
      worst.height = Math.max(worst.height, a.y);
      if (a.mode !== "ground") left = true;
      else if (left) break;
    }
    expect(left && worst.height > 0.3 && worst.eyesUp >= framing[0] && worst.eyesDown <= framing[1] && worst.chin < box.band && worst.crown > box.topBar - 10, `${key} jumps ${worst.height.toFixed(2)} m at zoom 100 with the eyes inside the framing ${framing.map((v) => v.toFixed(0)).join("-")} px throughout (${worst.eyesUp.toFixed(0)}-${worst.eyesDown.toFixed(0)}; lowest chin ${worst.chin.toFixed(0)}, highest crown ${worst.crown.toFixed(0)})`);
    await context.close();
  }

  // ---- the stroll ----
  const { context, page, log, step } = await clockedPage(browser, base, "screen=stroll", "stroll");
  logs.push(log);
  const keys = page.keyboard;
  /** Each head's box (padded) against the scarecrow's cross; returns the overlaps found. */
  const poleClear = async () => {
    const [pl, pt, pr, pb] = (await page.evaluate(() => window.game.test.poleOnScreen())).rect;
    const d = await debug(page), hits = [];
    for (let i = 0; i < d.actors.length; i++) {
      const b = (await page.evaluate((i) => window.game.test.headOnScreen(i), i))?.box;
      if (b && b[0] - 8 < pr && b[2] + 8 > pl && b[1] - 8 < pb && b[3] + 8 > pt) hits.push(`${d.actors[i].key} (head ${b.map(Math.round).join(",")}, cross ${[pl, pt, pr, pb].map(Math.round).join(",")})`);
    }
    return { hits, x: d.stroll.hero.x };
  };
  await step(20);
  let d = await debug(page);
  let clear = await poleClear();
  expect(d.stroll.followers.every((f) => Math.abs(placeError(d, f)) < 0.05) && !clear.hits.length, `the stroll starts in formation with the scarecrow's cross clear of every head${clear.hits.length ? `: ${clear.hits.join("; ")}` : ""}`);

  // Walking (held in pulses, so he never breaks into a run): they walk, Pomp may glide; the cadences.
  const falls = {}; // key → [game time of each footfall]
  const counted = {};
  const listen = (x) => {
    for (const a of x.actors) {
      if (counted[a.key] !== undefined && a.steps > counted[a.key]) (falls[a.key] ||= []).push(x.time);
      counted[a.key] = a.steps;
    }
  };
  let ranBeside = "", glided = false, walkedWith = 0, worstWalk = 0;
  for (let pulse = 0; pulse < 6; pulse++) {
    await keys.down("ArrowRight");
    for (let k = 0; k < 15; k++) {
      await step(3);
      d = await debug(page);
      if (pulse >= 2) listen(d);
      if (d.stroll.hero.clip !== "walk") continue;
      for (const f of d.stroll.followers) {
        if (f.clip === "run" && !f.glides) ranBeside = `${f.key} at ${d.stroll.hero.speed.toFixed(2)} m/s`;
        if (f.clip === "run" && f.glides) glided = true;
        if (f.clip === "walk") walkedWith++;
        if (pulse >= 4) worstWalk = Math.max(worstWalk, Math.abs(placeError(d, f)));
      }
    }
    await keys.up("ArrowRight");
    await step(1);
  }
  const cadence = (key) => {
    const t = falls[key] || [];
    return t.length > 2 ? (t.length - 1) / (t[t.length - 1] - t[0]) : 0;
  };
  const hero = cadence("stook"), wool = cadence("woolgather"), pomp = cadence("pomp");
  expect(!ranBeside && walkedWith > 0, `while he walks they walk, not run${glided ? " (Pomp glides, the bible's suit carrying him)" : ""}${ranBeside ? `; ran: ${ranBeside}` : ""}`);
  expect(worstWalk <= 0.3, `in formation while walking (each within ${worstWalk.toFixed(2)} m of its place; allowed 0.3)`);
  // (The bible's two steps to Stook's three hold at Woolgather's own pace; at Stook's, a third
  // quicker, his longest steps still come fewer than Stook's, catching up included.)
  expect(hero > 1 && wool > 0 && wool <= 1.65 && wool <= 0.95 * hero, `Woolgather walks at ${wool.toFixed(2)} steps/s to Stook's ${hero.toFixed(2)} (${(wool / hero).toFixed(2)}, at most 0.95; the bible's 2:3 is 0.67 at his own pace)`);
  expect((glided && pomp === 0) || (pomp > 0 && pomp <= 1.3 * 4.5), `Pomp ${pomp ? `steps ${pomp.toFixed(1)} a second (the bible: 4.5; at most 1.3×)` : "glides beside a walking hero (no steps)"}`);
  await step(150);
  d = await debug(page);
  clear = await poleClear();
  expect(d.stroll.followers.every((f) => f.speed === 0 && f.overlap < 0.2 && Math.abs(placeError(d, f)) <= 0.1) && !clear.hits.length, `after the walk they stand in formation at x ${d.stroll.hero.x.toFixed(2)} (${d.stroll.followers.map((f) => `${f.key} ${placeError(d, f).toFixed(2)}`).join(", ")}), the cross clear of every head${clear.hits.length ? `: ${clear.hits.join("; ")}` : ""}`);
  await shot(page, "clocked_stroll_walked");

  // Running: held for 4 s, the formation within 0.3 m by the end; then the stop.
  await keys.down("ArrowRight");
  await step(240);
  d = await debug(page);
  await keys.up("ArrowRight");
  expect(d.stroll.hero.clip === "run" && d.stroll.followers.every((f) => f.clip === "run" && Math.abs(placeError(d, f)) <= 0.3), `in formation while running (${d.stroll.followers.map((f) => `${f.key} ${f.clip} ${placeError(d, f).toFixed(2)} m off`).join(", ")})`);
  await shot(page, "clocked_stroll_running");
  await step(180);
  d = await debug(page);
  clear = await poleClear();
  expect(d.stroll.followers.every((f) => f.speed === 0 && f.overlap < 0.2 && Math.abs(placeError(d, f)) <= 0.1) && !clear.hits.length, `after the run they stand in formation (${d.stroll.followers.map((f) => `${f.key} ${placeError(d, f).toFixed(2)}`).join(", ")})${clear.hits.length ? `; the cross: ${clear.hits.join("; ")}` : ""}`);

  // A turn: two steps on, then back the other way and a stop. Nobody turns round more than once,
  // and once he stands nobody goes past its place (more than 0.1 m) to step back to it.
  await page.evaluate(() => window.game.test.placeHero(0));
  await step(20);
  const walkFor = async (key, each) => {
    await keys.down(key);
    for (let k = 0; k < 15; k++) {
      await step(3);
      if (each) await each();
    }
    await keys.up(key);
    await step(1);
  };
  await walkFor("ArrowRight");
  await walkFor("ArrowRight");
  const last = {}, dir = {}, turns = {}, past = {}, aim = {};
  let letGo = false, stopped = false;
  const track = async () => {
    const x = await debug(page);
    if (letGo && !stopped && x.stroll.hero.speed === 0) {
      stopped = true;
      for (const f of x.stroll.followers) {
        const err = x.stroll.hero.x + x.stroll.hero.facing * PLACE[f.key] - f.x;
        aim[f.key] = Math.abs(err) > 0.05 ? Math.sign(err) : 0;
      }
    }
    for (const f of x.stroll.followers) {
      const dx = f.x - (last[f.key] ?? f.x);
      last[f.key] = f.x;
      if (Math.abs(dx) > 0.004) {
        if (dir[f.key] && Math.sign(dx) !== dir[f.key]) turns[f.key] = (turns[f.key] || 0) + 1;
        dir[f.key] = Math.sign(dx);
      }
      if (stopped && aim[f.key]) past[f.key] = Math.max(past[f.key] ?? -Infinity, (f.x - (x.stroll.hero.x + x.stroll.hero.facing * PLACE[f.key])) * aim[f.key]);
    }
  };
  await track();
  for (let k = 0; k < 3; k++) await walkFor("ArrowLeft", track);
  letGo = true;
  for (let k = 0; k < 60; k++) {
    await step(3);
    await track();
  }
  d = await debug(page);
  const names = d.stroll.followers.map((f) => f.key);
  expect(stopped && names.every((k) => (turns[k] || 0) <= 1 && (past[k] ?? 0) <= 0.1), `a turn and a stop: ${names.map((k) => `${k} turns round ${turns[k] || 0}×, at most ${Math.max(0, past[k] ?? 0).toFixed(2)} m past its place`).join("; ")}`);
  expect(d.stroll.followers.every((f) => f.speed === 0 && Math.abs(placeError(d, f)) <= 0.1), `and they settle in formation facing left (${d.stroll.followers.map((f) => `${f.key} ${placeError(d, f).toFixed(2)}`).join(", ")})`);

  // Where the party stops by the scarecrow (each of them in front of its post in turn), its cross stays above their heads.
  const pole = (await page.evaluate(() => window.game.test.poleOnScreen())).x;
  const hits = [];
  for (const x of [pole, pole - PLACE.pomp, pole - PLACE.woolgather]) {
    await page.evaluate((x) => window.game.test.placeHero(x), x);
    await step(5);
    const r = await poleClear();
    hits.push(...r.hits.map((s) => `x ${x.toFixed(2)}: ${s}`));
  }
  expect(!hits.length, `stopped by the scarecrow, its cross is clear of every head${hits.length ? `: ${hits.join("; ")}` : ""}`);
  await shot(page, "clocked_stroll_pole");
  await context.close();
  return { errors: logs.flatMap((l) => l.errors), expected404: new Set(), fallbackWarnings: 0 };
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
    logs.push(await clocked(browser, base));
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
