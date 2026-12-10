// End-to-end test of the web app in headless Chromium (Playwright), driving the real UI:
// import videos of real people → on-device pose detection → editor → every export format,
// plus recording with a fake camera. Run: npm run test:browser
// Screenshots go to $SHOTS (if set).

import { createRequire } from "node:module";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { execFileSync } from "node:child_process";

import { startServer } from "../../tools/serve.mjs";
import { ensureFixtures } from "./fixtures.mjs";
import { readFBX } from "../../web/js/export/fbx_binary.js";

const require = createRequire(import.meta.url);
let playwright;
try {
  playwright = require("playwright");
} catch {
  playwright = require("/opt/node-tools/node_modules/playwright");
}

const SHOTS = process.env.SHOTS || null;
let failures = 0;
const expect = (ok, what) => {
  console.log(`  ${ok ? "PASS" : "FAIL"}: ${what}`);
  if (!ok) failures++;
};

/** Pause or resume the editor's playback (the ⏸/▶ button). */
async function setPlay(page, on) {
  const btn = page.locator(".transport button.icon");
  if (((await btn.textContent()) === "⏸") !== on) await btn.click();
}

async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`) });
}

/** Solve the newest saved take in the page and measure a few joint angles at its middle frame. */
async function measureNewestTake(page) {
  return page.evaluate(async () => {
    const { listTakes, loadTake } = await import("/js/store/takes_db.js");
    const { solveWithSettings, detectionRate } = await import("/js/motion/take.js");
    const { forwardKinematics, BONE_INDEX: B } = await import("/js/motion/skeleton.js");
    const take = await loadTake((await listTakes())[0].id);
    const clip = solveWithSettings(take);
    const f = Math.floor(clip.frameCount / 2);
    const fk = forwardKinematics(clip.local[f], clip.root[f]);
    const P = (n) => fk.pos[B[n]];
    const dir = (a, b) => {
      const d = [0, 1, 2].map((i) => P(b)[i] - P(a)[i]);
      const l = Math.hypot(...d);
      return d.map((v) => v / l);
    };
    const deg = (r) => (r * 180) / Math.PI;
    const bend = (a, b, c) => deg(Math.acos(Math.max(-1, Math.min(1, dir(a, b).reduce((s, v, i) => s + v * dir(b, c)[i], 0)))));
    return {
      rate: detectionRate(take),
      frames: clip.frameCount,
      armElevL: deg(Math.asin(dir("LeftArm", "LeftHand")[1])),
      armElevR: deg(Math.asin(dir("RightArm", "RightHand")[1])),
      handSpan: Math.hypot(P("LeftHand")[0] - P("RightHand")[0], P("LeftHand")[2] - P("RightHand")[2]),
      kneeL: bend("LeftUpLeg", "LeftLeg", "LeftFoot"),
      kneeR: bend("RightUpLeg", "RightLeg", "RightFoot"),
    };
  });
}

async function importAndProcess(page, file, label) {
  await page.locator('input[type=file]').setInputFiles(file);
  await page.getByRole("button", { name: "Find the motion" }).waitFor();
  await page.waitForFunction(() => !document.querySelector("button.primary.big")?.disabled, null, { timeout: 30000 });
  await shot(page, `${label}_1_process`);
  const t0 = Date.now();
  await page.getByRole("button", { name: "Find the motion" }).click();
  await page.waitForTimeout(1500);
  await shot(page, `${label}_2_processing`);
  await page.getByRole("button", { name: "Export" }).waitFor({ timeout: 240000 });
  console.log(`  processed ${label} in ${((Date.now() - t0) / 1000).toFixed(1)} s`);
  await page.waitForTimeout(2000);
  await shot(page, `${label}_3_editor`);
}

async function download(page, card, button = "Save") {
  const [dl] = await Promise.all([
    page.waitForEvent("download", { timeout: 120000 }),
    page.locator(".card.format", { hasText: card }).getByRole("button", { name: button }).click(),
  ]);
  const path = join(mkdtempSync(join(tmpdir(), "pm-dl-")), dl.suggestedFilename());
  await dl.saveAs(path);
  return { path, name: dl.suggestedFilename(), bytes: readFileSync(path) };
}

async function main() {
  const fixtures = ensureFixtures();
  const server = await startServer(0);
  const port = server.address().port;
  const browser = await playwright.chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  const context = await browser.newContext({ viewport: { width: 412, height: 860 }, acceptDownloads: true, permissions: ["camera"] });
  const page = await context.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

  console.log("\n== home ==");
  await page.goto(`http://localhost:${port}/`);
  await page.getByRole("heading", { name: "PocketMocap" }).waitFor();
  expect(await page.getByText("No takes yet").isVisible(), "a fresh install shows no takes");
  await shot(page, "0_home");

  console.log("\n== yoga video: import → detect → solve ==");
  await importAndProcess(page, fixtures.yoga, "yoga");
  const yoga = await measureNewestTake(page);
  console.log(`  ${JSON.stringify(Object.fromEntries(Object.entries(yoga).map(([k, v]) => [k, +v.toFixed?.(2) || v])))}`);
  expect(yoga.rate > 0.95, `a person is found in almost every frame (${Math.round(yoga.rate * 100)}%)`);
  expect(Math.abs(yoga.armElevL) < 25 && Math.abs(yoga.armElevR) < 25, "warrior pose: both arms held out level");
  expect(yoga.handSpan > 1.2, `warrior pose: arms spread wide (${yoga.handSpan.toFixed(2)} m between hands)`);
  expect(Math.max(yoga.kneeL, yoga.kneeR) > 50, `warrior pose: front knee clearly bent (${Math.max(yoga.kneeL, yoga.kneeR).toFixed(0)}°)`);

  console.log("\n== clean-up switches ==");
  const lvl = page.getByRole("checkbox", { name: "Level shoulders" });
  expect(!(await lvl.isChecked()), "level shoulders is off by default");
  await page.locator("label.switch", { hasText: "Level shoulders" }).click();
  await page.waitForTimeout(800);
  expect(await page.getByRole("checkbox", { name: "Level shoulders" }).isChecked(), "tapping Level shoulders turns it on");
  expect(await page.getByRole("checkbox", { name: "Lock feet" }).isDisabled(), "Lock feet waits for Follow movement");
  const limits = page.getByRole("checkbox", { name: "Human joint limits" });
  expect(await limits.isChecked(), "human joint limits are on by default");
  const hinges = await page.evaluate(async () => {
    const { listTakes, loadTake } = await import("/js/store/takes_db.js");
    const { solveWithSettings } = await import("/js/motion/take.js");
    const { qrotate } = await import("/js/motion/math.js");
    const { BONE_INDEX: B } = await import("/js/motion/skeleton.js");
    const clip = solveWithSettings(await loadTake((await listTakes())[0].id));
    const m = (q, s) => (s === "Right" ? [q[0], -q[1], -q[2], q[3]] : q);
    let knee = Infinity, elbow = Infinity;
    for (const q of clip.local) {
      for (const s of ["Left", "Right"]) {
        const k = qrotate(m(q[B[`${s}Leg`]], s), [0, -1, 0]);
        const e = qrotate(m(q[B[`${s}ForeArm`]], s), [1, 0, 0]);
        knee = Math.min(knee, (Math.atan2(-k[2], -k[1]) * 180) / Math.PI);
        elbow = Math.min(elbow, (Math.atan2(e[2], e[0]) * 180) / Math.PI);
      }
    }
    return { knee, elbow };
  });
  expect(hinges.knee >= -5.5 && hinges.elbow >= -5.5, `no knee or elbow bends backward (least bend: knees ${hinges.knee.toFixed(1)}°, elbows ${hinges.elbow.toFixed(1)}°)`);
  await page.locator("label.switch", { hasText: "Human joint limits" }).click();
  await page.waitForTimeout(800);
  expect(!(await page.getByRole("checkbox", { name: "Human joint limits" }).isChecked()), "tapping Human joint limits turns them off");
  await page.locator("label.switch", { hasText: "Human joint limits" }).click();
  await page.waitForTimeout(800);
  await page.locator("h2", { hasText: "Clean-up" }).scrollIntoViewIfNeeded();
  await shot(page, "yoga_3c_cleanup");
  await page.locator("label.switch", { hasText: "Level shoulders" }).click(); // back off for the checks below
  await page.waitForTimeout(800);

  console.log("\n== blend with a stock animation ==");
  await page.locator(".blend-select").selectOption("sitChair");
  await page.waitForTimeout(900);
  const sat = await measureNewestTake(page);
  const hipsY = await page.evaluate(async () => {
    const { listTakes, loadTake } = await import("/js/store/takes_db.js");
    const { solveWithSettings } = await import("/js/motion/take.js");
    const { forwardKinematics, BONE_INDEX: B } = await import("/js/motion/skeleton.js");
    const take = await loadTake((await listTakes())[0].id);
    const clip = solveWithSettings(take);
    const f = Math.floor(clip.frameCount / 2);
    return forwardKinematics(clip.local[f], clip.root[f]).pos[B.Hips][1];
  });
  expect(hipsY > 0.4 && hipsY < 0.6, `blending with “Sitting (chair)” seats the character (hips at ${hipsY.toFixed(2)} m)`);
  expect(Math.abs(sat.armElevL) < 25 && Math.abs(sat.armElevR) < 25, "the arms still follow the video (warrior arms held out while seated)");
  expect(await page.locator(".blend-part.stock").count() === 3, "legs, hips and position come from the stock pose");
  await page.locator(".blend-select").scrollIntoViewIfNeeded();
  await shot(page, "yoga_3d_blend");
  await page.locator(".blend-select").selectOption("");
  await page.waitForTimeout(800);
  const back = await measureNewestTake(page);
  expect(Math.max(back.kneeL, back.kneeR) > 50, "choosing None brings back the captured lunge");

  console.log("\n== tweak with words ==");
  const prompt = page.getByPlaceholder(/raise the arms/);
  await prompt.fill("raise the arms 30 degrees and slow it down by half");
  await prompt.press("Enter");
  const reply = () => page.locator(".reply").textContent();
  await page.waitForTimeout(800); // settings are saved shortly after a change
  const r1 = await reply();
  expect(/Raised both arms 30°/.test(r1) && /0\.5× speed/.test(r1), `the reply says what changed (“${r1}”)`);
  const tw = await measureNewestTake(page);
  expect(tw.frames === yoga.frames * 2 - 1, `half speed doubles the frames (${yoga.frames} → ${tw.frames})`);
  expect(Math.abs(tw.armElevL - yoga.armElevL - 30) < 3 && Math.abs(tw.armElevR - yoga.armElevR - 30) < 3,
    `both arms are raised 30° (${yoga.armElevL.toFixed(0)}° → ${tw.armElevL.toFixed(0)}°, ${yoga.armElevR.toFixed(0)}° → ${tw.armElevR.toFixed(0)}°)`);
  expect(await page.locator(".tweak").count() === 2, "both tweaks are listed");
  await page.locator(".tweak", { hasText: "speed" }).getByRole("button").click();
  await page.waitForTimeout(800);
  expect((await measureNewestTake(page)).frames === yoga.frames && await page.locator(".tweak").count() === 1, "✕ removes a tweak");
  await prompt.fill("do a backflip");
  await prompt.press("Enter");
  expect(/Didn.t understand “do a backflip”/.test(await reply()) && await page.locator(".tweak").count() === 1, "an instruction it can't do is reported, nothing changes");
  await page.locator(".chip", { hasText: "make it loop" }).click();
  expect(await page.locator(".tweak").count() === 2, "a suggestion chip applies its tweak");
  // Follow-ups use the tweaks already applied as context.
  await prompt.fill("actually, remove the loop");
  await prompt.press("Enter");
  await page.waitForTimeout(800);
  expect(await page.locator(".tweak").count() === 1 && /Removed “Seamless loop/.test(await reply()), "“remove the loop” removes that tweak");
  await prompt.fill("a lot more");
  await prompt.press("Enter");
  await page.waitForTimeout(800);
  const more = await measureNewestTake(page);
  expect(/More: Raised both arms 60°/.test(await reply()) && Math.abs(more.armElevL - yoga.armElevL - 60) < 4,
    `“a lot more” doubles the last tweak (arms ${yoga.armElevL.toFixed(0)}° → ${more.armElevL.toFixed(0)}°)`);
  await prompt.fill("hmm make it 30 degrees");
  await prompt.press("Enter");
  await page.waitForTimeout(400);
  expect(/Changed: Raised both arms 30°/.test(await reply()) && await page.locator(".tweak").count() === 1, "“make it 30 degrees” changes the amount");
  await prompt.fill("cn you plese make it loopp");
  await prompt.press("Enter");
  await page.waitForTimeout(400);
  expect(await page.locator(".tweak").count() === 2, "typos and polite wording are understood");
  await shot(page, "yoga_3b_tweaks");
  await prompt.fill("undo");
  await prompt.press("Enter");
  await page.waitForTimeout(800);
  expect(await page.locator(".tweak").count() === 1 && /Undid/.test(await reply()), "undo takes back the last change");
  await prompt.fill("lean forward at the end, then what have I changed?");
  await prompt.press("Enter");
  await page.waitForTimeout(800);
  expect(/Leans forward 10° \([\d.]+–[\d.]+ s\)/.test(await page.locator(".tweaks").textContent()) && /2 tweaks so far/.test(await reply()),
    "a time window and a question about the tweaks are understood");
  await prompt.fill("make the lean 20 degrees");
  await prompt.press("Enter");
  await page.waitForTimeout(800);
  expect(/Leans forward 20°/.test(await page.locator(".tweaks").textContent()), "an earlier tweak can be changed by name");

  console.log("\n== preview characters ==");
  // Tapping the source video hides it; the "Video" button brings it back (and it's remembered).
  await page.locator(".pip").click();
  expect(!(await page.locator(".pip").isVisible()) && await page.getByRole("button", { name: "Show the video" }).isVisible(), "tapping the video hides it and shows a Video button");
  await page.getByRole("button", { name: "Show the video" }).click();
  expect(await page.locator(".pip").isVisible() && !(await page.getByRole("button", { name: "Show the video" }).isVisible()), "the Video button brings the video back");
  await page.locator(".pip").click(); // hidden for the character screenshots below
  await setPlay(page, false);
  const looks = {};
  for (const name of ["Human", "Cat", "Dog", "Skeleton", "Mannequin"]) {
    const t0 = Date.now();
    await page.locator(".avatar-pick button", { hasText: name }).click();
    await page.locator(`.viewer canvas[data-avatar="${name.toLowerCase()}"]`).waitFor({ timeout: 30000 });
    await page.waitForTimeout(300);
    looks[name] = await page.locator(".viewer canvas[data-engine]").screenshot();
    console.log(`  ${name}: switched in ${Date.now() - t0} ms`);
    await shot(page, `avatar_${name.toLowerCase()}`);
  }
  const distinct = new Set(Object.values(looks).map((b) => b.toString("base64"))).size;
  expect(distinct === 5, `each character looks different in the preview (${distinct} of 5)`);
  await page.locator(".avatar-pick button", { hasText: "Cat" }).click();
  expect(await page.locator(".avatar-pick button.on").textContent() === "Cat", "the chosen character is highlighted");
  await setPlay(page, true);

  console.log("\n== export every format ==");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByText("For game engines").waitFor();
  expect(await page.locator(".seg button.on", { hasText: "Cat" }).count() === 1, "video/GIF export uses the character picked in the editor");
  await shot(page, "yoga_4_export");
  expect(await page.getByText(/Includes your tweaks: Raised both arms 30°/).isVisible(), "the export screen lists the tweaks it includes");
  const fbx = await download(page, "FBX — Unreal");
  const parsed = readFBX(new Uint8Array(fbx.bytes));
  const limbs = parsed.nodes.find((n) => n.name === "Objects").children.filter((o) => o.name === "Model" && o.props[2].v === "LimbNode");
  expect(fbx.name.endsWith(".fbx") && limbs.length === 22, `FBX downloaded with 22 bones (${fbx.bytes.length} bytes)`);
  const glb = await download(page, "glTF / GLB");
  const report = await require("gltf-validator").validateBytes(new Uint8Array(glb.bytes));
  expect(report.issues.numErrors === 0, `GLB passes the glTF validator (${glb.bytes.length} bytes)`);
  const bvh = await download(page, "BVH motion capture");
  expect(/Frames: \d+/.test(bvh.bytes.toString()) && bvh.bytes.toString().includes("ROOT Hips"), "BVH downloaded");
  const gif = await download(page, "Animated GIF");
  let gifFrames = 0;
  try {
    gifFrames = +execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", gif.path]).toString().trim();
  } catch (e) {
    console.log("  ffprobe:", e.message);
  }
  expect(gif.bytes.subarray(0, 6).toString() === "GIF89a" && gifFrames > 10, `GIF rendered and decodes (${(gif.bytes.length / 1024).toFixed(0)} KB, ${gifFrames} frames)`);
  await page.locator(".seg button", { hasText: "Green screen" }).click();
  const vid = await download(page, "Video of the animation");
  let dur = 0;
  try {
    dur = +execFileSync("ffprobe", ["-v", "error", "-count_frames", "-show_entries", "stream=nb_read_frames", "-of", "csv=p=0", vid.path]).toString().trim();
  } catch (e) {
    console.log("  ffprobe:", e.message);
  }
  expect(vid.bytes.length > 10000 && dur > 10, `video rendered (${vid.name}, ${(vid.bytes.length / 1024).toFixed(0)} KB, ${dur} frames)`);
  if (SHOTS) execFileSync("cp", [gif.path, join(SHOTS, "export.gif")]);

  console.log("\n== standing video ==");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await page.locator(".card.take").first().waitFor({ timeout: 10000 });
  expect(await page.locator(".card.take").count() === 1, "the yoga take is listed on the home screen");
  await importAndProcess(page, fixtures.standing, "standing");
  const st = await measureNewestTake(page);
  console.log(`  ${JSON.stringify(Object.fromEntries(Object.entries(st).map(([k, v]) => [k, +v.toFixed?.(2) || v])))}`);
  expect(st.rate > 0.95, `a person is found in almost every frame (${Math.round(st.rate * 100)}%)`);
  expect(st.kneeL < 25 && st.kneeR < 25, `standing: legs straight (knees ${st.kneeL.toFixed(0)}°, ${st.kneeR.toFixed(0)}°)`);
  expect(st.armElevL < -30 && st.armElevR < -10, "standing: arms down, not raised");

  console.log("\n== legs out of the picture: only the upper body animates ==");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await importAndProcess(page, fixtures.yogaUpper, "upper");
  const up = await measureNewestTake(page);
  console.log(`  ${JSON.stringify(Object.fromEntries(Object.entries(up).map(([k, v]) => [k, +v.toFixed?.(2) || v])))}`);
  expect(up.rate > 0.95, `the person is found (${Math.round(up.rate * 100)}%)`);
  expect(Math.abs(up.armElevL) < 25 && Math.abs(up.armElevR) < 25, `the arms (in view) are still held out level (${up.armElevL.toFixed(0)}°, ${up.armElevR.toFixed(0)}°)`);
  expect(up.kneeL < 1 && up.kneeR < 1, `the legs (out of view) stand straight instead of a guessed lunge (knees ${up.kneeL.toFixed(1)}°, ${up.kneeR.toFixed(1)}°)`);
  const outRow = await page.locator(".kv", { hasText: "Out of view" }).textContent().catch(() => "");
  expect(/legs/.test(outRow), `the editor says the legs were out of view (“${outRow}”)`);
  await shot(page, "upper_editor");
  await page.locator(".seg button", { hasText: "Guess them" }).click();
  await page.waitForTimeout(800);
  const guess = await measureNewestTake(page);
  console.log(`  with "Guess them": knees ${guess.kneeL.toFixed(0)}°, ${guess.kneeR.toFixed(0)}°`);
  expect(Math.max(guess.kneeL, guess.kneeR) > 5, "“Guess them” brings back the detector's guess for the legs");

  console.log("\n== two people in one video ==");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await page.locator('input[type=file]').setInputFiles(fixtures.duo);
  await page.getByRole("button", { name: "Find the motion" }).waitFor();
  await page.waitForFunction(() => !document.querySelector("button.primary.big")?.disabled, null, { timeout: 30000 });
  await page.locator(".seg button", { hasText: "Two people" }).click();
  await shot(page, "duo_1_process");
  const tDuo = Date.now();
  await page.getByRole("button", { name: "Find the motion" }).click();
  await page.getByRole("button", { name: "Export" }).waitFor({ timeout: 240000 });
  console.log(`  processed the two-person clip in ${((Date.now() - tDuo) / 1000).toFixed(1)} s`);
  await page.waitForTimeout(2000);
  const duo = () => page.evaluate(async () => {
    const { listTakes, loadTake } = await import("/js/store/takes_db.js");
    const { solveWithSettings, detectionRate, peopleCount, personFrames } = await import("/js/motion/take.js");
    const { forwardKinematics, BONE_INDEX: B } = await import("/js/motion/skeleton.js");
    const take = await loadTake((await listTakes())[0].id);
    const clip = solveWithSettings(take);
    const deg = (r) => (r * 180) / Math.PI;
    const hipsX = (fr) => (fr.image ? (fr.image[23][0] + fr.image[24][0]) / 2 : null);
    const [p1, p2] = [personFrames(take, 0), personFrames(take, 1)];
    const both = p1.map((fr, i) => [hipsX(fr), hipsX(p2[i] || {})]).filter(([a, b]) => a !== null && b !== null);
    const person = (c) => {
      const f = Math.floor(c.frameCount / 2);
      const fk = forwardKinematics(c.local[f], c.root[f]);
      const P = (n) => fk.pos[B[n]];
      const dir = (a, b) => {
        const d = [0, 1, 2].map((i) => P(b)[i] - P(a)[i]);
        const l = Math.hypot(...d);
        return d.map((v) => v / l);
      };
      const bend = (a, b, c2) => deg(Math.acos(Math.max(-1, Math.min(1, dir(a, b).reduce((s, v, i) => s + v * dir(b, c2)[i], 0)))));
      return { x: c.root[f][0], knee: Math.max(bend("LeftUpLeg", "LeftLeg", "LeftFoot"), bend("RightUpLeg", "RightLeg", "RightFoot")),
        armL: deg(Math.asin(dir("LeftArm", "LeftHand")[1])), armR: deg(Math.asin(dir("RightArm", "RightHand")[1])),
        upperL: deg(Math.asin(dir("LeftArm", "LeftForeArm")[1])) };
    };
    return { people: peopleCount(take), rates: [detectionRate(take, 0), detectionRate(take, 1)], bothFrames: both.length,
      leftRight: both.every(([a, b]) => a < b), solved: (clip.people || [clip]).map((c) => (c ? person(c) : null)),
      viewer: document.querySelector(".viewer canvas")?.dataset.people };
  });
  const d1 = await duo();
  console.log(`  ${JSON.stringify(d1, (k, v) => (typeof v === "number" ? +v.toFixed(2) : v))}`);
  expect(d1.people === 2 && d1.rates.every((r) => r > 0.9), `both people are tracked through the clip (${d1.rates.map((r) => Math.round(r * 100)).join("%, ")}%)`);
  expect(d1.leftRight, `person 1 stays the one on the left in every frame (${d1.bothFrames} frames with both)`);
  expect(d1.viewer === "2", "the editor shows two characters");
  expect(d1.solved[0].x < d1.solved[1].x, "in the scene, person 1 stands to the left of person 2");
  expect(d1.solved[0].knee > 50 && d1.solved[1].knee < 25, `person 1 lunges (knee ${d1.solved[0].knee.toFixed(0)}°), person 2 stands (knee ${d1.solved[1].knee.toFixed(0)}°)`);
  expect(Math.abs(d1.solved[0].armL) < 25 && Math.abs(d1.solved[0].armR) < 25 && d1.solved[1].armL < -10, "person 1's arms are held out, person 2's hang down");
  expect(await page.locator(".person-pick .seg button.on").textContent() === "Both", "tweaks go to both people until one is picked");
  await prompt.fill("person 2 raise the arms 30 degrees");
  await prompt.press("Enter");
  await page.waitForTimeout(900);
  const d2 = await duo();
  expect(/Person 2: Raised both arms 30°/.test(await reply()) && await page.locator(".person-pick .seg button.on").textContent() === "Person 2",
    `“person 2 …” tweaks person 2 and selects them (“${await reply()}”)`);
  // (Upper arms: person 2 holds a hand to the chest, so the whole arm's direction moves less.)
  expect(Math.abs(d2.solved[0].upperL - d1.solved[0].upperL) < 2 && Math.abs(d2.solved[1].upperL - d1.solved[1].upperL - 30) < 4,
    `only person 2's arms go up (upper arm: person 1 ${d1.solved[0].upperL.toFixed(0)}° → ${d2.solved[0].upperL.toFixed(0)}°, person 2 ${d1.solved[1].upperL.toFixed(0)}° → ${d2.solved[1].upperL.toFixed(0)}°)`);
  await setPlay(page, false);
  if (await page.getByRole("button", { name: "Show the video" }).isVisible()) await page.getByRole("button", { name: "Show the video" }).click();
  await page.locator(".avatar-pick button", { hasText: "Mannequin" }).click();
  await page.locator('.viewer canvas[data-avatar="mannequin"]').waitFor({ timeout: 30000 });
  await page.waitForTimeout(500);
  await shot(page, "duo_2_editor");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByText("For game engines").waitFor();
  await shot(page, "duo_3_export");
  const limbNames = (bytes) => readFBX(new Uint8Array(bytes)).nodes.find((n) => n.name === "Objects").children
    .filter((o) => o.name === "Model" && o.props[2].v === "LimbNode").map((o) => o.props[1].v.split("\u0000")[0]);
  const fbx2 = limbNames((await download(page, "FBX — Unreal")).bytes);
  expect(fbx2.length === 44 && fbx2.includes("Person1_Hips") && fbx2.includes("Person2_Hips"), `FBX with both people: two rigs (${fbx2.length} bones)`);
  const glb2 = await download(page, "glTF / GLB");
  const rep2 = await require("gltf-validator").validateBytes(new Uint8Array(glb2.bytes));
  const glbJson = JSON.parse(glb2.bytes.subarray(20, 20 + glb2.bytes.readUInt32LE(12)).toString());
  expect(rep2.issues.numErrors === 0 && glbJson.skins?.length === 2, `GLB with both people is valid with two skins (${glbJson.skins?.length})`);
  const bvhs = new Promise((resolve) => {
    const seen = [];
    const on = (dl) => {
      seen.push(dl.suggestedFilename());
      if (seen.length === 2) {
        page.off("download", on);
        resolve(seen);
      }
    };
    page.on("download", on);
  });
  await page.locator(".card.format", { hasText: "BVH motion capture" }).getByRole("button", { name: "Save" }).click();
  const bvhNames = await Promise.race([bvhs, new Promise((r) => setTimeout(() => r([]), 30000))]);
  expect(bvhNames.length === 2 && bvhNames.every((n) => /_person[12]\.bvh$/.test(n)), `BVH saves a file per person (${bvhNames.join(", ")})`);
  await page.locator(".seg button", { hasText: "Person 2" }).click();
  const one = await download(page, "FBX — Unreal");
  expect(one.name.endsWith("_person2.fbx") && limbNames(one.bytes).length === 22, `one person on their own: ${one.name} with 22 bones`);

  console.log("\n== about & licences ==");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await page.getByRole("button", { name: "About & licences" }).click();
  await page.getByText("Quaternius", { exact: false }).first().waitFor();
  await page.locator("details summary", { hasText: "three.js" }).click();
  await page.locator(".licence-text", { hasText: "Permission is hereby granted" }).waitFor({ timeout: 5000 });
  expect(true, "the about screen credits Quaternius and shows the three.js licence");
  await page.locator("details summary", { hasText: "MediaPipe" }).click();
  await page.locator(".licence-text", { hasText: "Apache License" }).waitFor({ timeout: 5000 });
  expect(true, "the MediaPipe Apache 2.0 licence text loads");
  await shot(page, "about");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await page.locator(".appearance button", { hasText: "Light" }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme) === "light", "the light theme can be chosen");
  await shot(page, "home_light");
  await page.locator(".appearance button", { hasText: "Dark" }).click();
  expect(await page.evaluate(() => document.documentElement.dataset.theme) === "dark", "and the dark one");
  await page.locator(".appearance button", { hasText: "System" }).click();

  console.log("\n== stock animations ==");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await page.getByRole("button", { name: /Stock animations/ }).click();
  await page.locator(".lib-item", { hasText: "Sitting (chair)" }).waitFor();
  expect(await page.locator(".lib-item").count() >= 25, `the library lists poses and moves (${await page.locator(".lib-item").count()})`);
  await page.waitForTimeout(800);
  await shot(page, "stock_1_library");
  await page.locator(".lib-item", { hasText: "Sitting (chair)" }).click();
  await page.waitForTimeout(600);
  expect((await page.locator(".lib-title").textContent()) === "Sitting (chair)", "tapping an item previews it");
  await shot(page, "stock_2_sit");
  await page.locator(".lib-item", { hasText: /^Run/ }).click();
  await page.getByRole("button", { name: "Use this" }).click();
  await page.getByRole("button", { name: "Export" }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(1200);
  await shot(page, "stock_3_editor");
  const run = await page.evaluate(async () => {
    const { listTakes, loadTake } = await import("/js/store/takes_db.js");
    const { solveWithSettings } = await import("/js/motion/take.js");
    const take = await loadTake((await listTakes())[0].id);
    const clip = solveWithSettings(take);
    take.settings.root = "track";
    const moving = solveWithSettings(take);
    return { stock: take.stock, frames: clip.frameCount, thumb: !!take.thumb, travel: moving.root.at(-1)[2],
      panel: document.querySelector(".panel").textContent };
  });
  expect(run.stock === "run" && run.frames > 20, `“Use this” makes a take from the stock run (${run.frames} frames)`);
  expect(run.thumb, "the stock take gets a thumbnail for the takes list");
  expect(run.travel > 1, `with Follow movement the run travels forward (${run.travel.toFixed(2)} m)`);
  expect(/Stock animation/.test(run.panel) && !/Person found/.test(run.panel), "the editor shows stock info instead of capture stats");
  await page.locator(".promptbox input").fill("mirror it and make it slower");
  await page.getByRole("button", { name: "Apply" }).click();
  await page.waitForTimeout(600);
  expect(/Mirrored/i.test(await page.locator(".reply").textContent()), "prompt tweaks work on stock animations");
  await page.getByRole("button", { name: "Export" }).click();
  await page.getByText("For game engines").waitFor();
  const sfbx = await download(page, "FBX — Unreal");
  expect(sfbx.name.endsWith(".fbx") && sfbx.bytes.length > 10000, `the stock run exports as FBX (${sfbx.bytes.length} bytes)`);
  const sglb = await download(page, "glTF / GLB");
  const srep = await require("gltf-validator").validateBytes(new Uint8Array(sglb.bytes));
  expect(srep.issues.numErrors === 0, "the stock run's GLB passes the glTF validator");

  console.log("\n== record with the (fake) camera ==");
  await page.evaluate(() => window.pocketmocap.nav.home());
  await page.getByRole("button", { name: "● Record" }).click();
  await page.waitForFunction(() => document.querySelector("video")?.readyState >= 2, null, { timeout: 20000 });
  await page.getByRole("button", { name: /⏱/ }).click(); // 3 s → 10 s
  await page.getByRole("button", { name: /⏱/ }).click(); // 10 s → off
  await shot(page, "record_1_preview");
  await page.locator(".shutter").click();
  await page.waitForTimeout(2500);
  await page.locator(".shutter").click();
  await page.getByRole("button", { name: "Find the motion" }).waitFor({ timeout: 20000 });
  await page.waitForFunction(() => !document.querySelector("button.primary.big")?.disabled, null, { timeout: 30000 });
  expect(true, "a recording goes straight to processing");
  await page.getByRole("button", { name: "Find the motion" }).click();
  await page.getByText("No person found").waitFor({ timeout: 120000 });
  expect(true, "a video with nobody in it says so instead of making a broken take");
  await shot(page, "record_2_no_person");

  console.log("\n== record a person walking (fake camera plays a real video) ==");
  // The person walks away from the camera, so their face is never clearly visible, and they are
  // moving: the take must open in the editor and actually animate.
  const browser2 = await playwright.chromium.launch({
    args: ["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", `--use-file-for-fake-video-capture=${fixtures.walkCamera}`,
      "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
  });
  const ctx2 = await browser2.newContext({ viewport: { width: 412, height: 860 }, permissions: ["camera"] });
  const p2 = await ctx2.newPage();
  p2.on("pageerror", (e) => errors.push(String(e)));
  p2.on("console", (m) => m.type() === "error" && errors.push(m.text()));
  await p2.goto(`http://localhost:${port}/`);
  await p2.getByRole("button", { name: "● Record" }).click();
  await p2.waitForFunction(() => document.querySelector("video")?.readyState >= 2, null, { timeout: 20000 });
  await p2.getByRole("button", { name: /⏱/ }).click();
  await p2.getByRole("button", { name: /⏱/ }).click();
  await p2.waitForTimeout(1500);
  await p2.locator(".shutter").click();
  await p2.waitForTimeout(3500);
  await p2.locator(".shutter").click();
  await p2.getByRole("button", { name: "Find the motion" }).waitFor({ timeout: 20000 });
  await p2.waitForFunction(() => !document.querySelector("button.primary.big")?.disabled, null, { timeout: 30000 });
  await p2.getByRole("button", { name: "Find the motion" }).click();
  await p2.getByRole("button", { name: "Export" }).waitFor({ timeout: 300000 });
  await p2.waitForTimeout(1500);
  await shot(p2, "walk_editor");
  const walk = await p2.evaluate(async () => {
    const { listTakes, loadTake } = await import("/js/store/takes_db.js");
    const { solveWithSettings, detectionRate } = await import("/js/motion/take.js");
    const take = await loadTake((await listTakes())[0].id);
    const clip = solveWithSettings(take);
    let maxTurn = 0; // how far the legs rotate away from their first pose over the take
    const B = (await import("/js/motion/skeleton.js")).BONE_INDEX;
    const { qangle } = await import("/js/motion/math.js");
    for (const q of clip.local) for (const b of ["LeftUpLeg", "RightUpLeg", "LeftLeg", "RightLeg"]) maxTurn = Math.max(maxTurn, qangle(q[B[b]], clip.local[0][B[b]]));
    return { rate: detectionRate(take), duration: take.duration, frames: clip.frameCount, legMotion: (maxTurn * 180) / Math.PI,
      panel: document.querySelector(".panel")?.textContent.includes("couldn't be opened") };
  });
  console.log(`  ${JSON.stringify(walk)}`);
  expect(!walk.panel && walk.frames > 30, `the recorded take opens in the editor (${walk.frames} frames)`);
  expect(walk.rate > 0.8, `the walking person is found (${Math.round(walk.rate * 100)}% of frames)`);
  expect(walk.duration > 2.5 && walk.duration < 5, `the recording is as long as it was recorded (${walk.duration.toFixed(1)} s for ~3.5 s)`);
  expect(walk.legMotion > 15, `the legs animate (they swing up to ${walk.legMotion.toFixed(0)}°)`);
  await browser2.close();

  const real = errors.filter((e) => !/GPU|WebGL|gl_|swiftshader|GroupMarker|Automatic fallback/i.test(e));
  if (real.length) console.log("  page errors:\n   " + real.slice(0, 10).join("\n   "));
  expect(real.length === 0, "no errors in the page");
  await browser.close();
  server.close();
  console.log(`\n${failures} failure(s)`);
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
