// The stroll: a taste of the side-scroller. The camera looks side-on along the lane and follows
// the hero (leading a little in the way he walks); the other two follow behind in a loose line.
//
// The hero: hold left or right to walk, keep holding (or toggle Run, or hold Shift) to break
// into a run; let go and he slows to a stop. Reversing brakes, then turns him round past the
// camera in a quick turn. Jump is a ballistic arc (jump → fall → land clips; the figure itself
// is lifted, the animator keeps the hips on the ground). Signature plays his flourish.
// Every gait plays at ground speed / anim.speedOf(gait), so feet do not slide.
//
// The followers: each aims for a spot behind where the hero was a moment ago (a little delay,
// more for the second one), at their own gait: they walk, hurry, run to catch up when left
// behind, hop when he hops, idle when he stops and turn to look at him. They walk a little
// further back on the lane (z), so they can pass him when he turns round.
//
// Controls: on-screen pad (bottom left), jump and signature (bottom right), Run toggle;
// keyboard: arrows or A/D, Space/W/↑ to jump, E for the signature, Shift to run.
// body[data-hero-x] / [data-hero-y] (m) are kept up to date for the browser test.

import { CAST } from "../chars/cast.js";
import { STAGE_VIEWS } from "../world/stage.js";
import { holdButton, haptic } from "../engine/input.js";
import { h, cut, sketch, press, ICONS } from "./dom.js";

/** Where the stroll starts (x), and the followers' places on the lane behind the path (z). */
const START_X = -9;
const FOLLOW_Z = [-0.42, -0.86];
/** Each follower's gap behind the hero (m) and how far behind in time it follows (s). */
const FOLLOW_GAP = [1.35, 2.7];
const FOLLOW_DELAY = [0.3, 0.62];
/** The hero's take-off speed (m/s) and the followers' smaller hops. */
const HERO_JUMP = 6.4, FOLLOW_JUMP = 4.6;
/** Holding a direction this long (s) breaks into a run. */
const RUN_AFTER = 0.85;
/** Facing when standing still: three-quarters toward the camera (radians from facing it). */
const STAND_YAW = 1.12;
const HISTORY = 256;

/**
 * @param {object} ctx  the app context from main.js
 */
export function createStroll(ctx) {
  const { stage, troupe, director } = ctx;
  const actors = troupe.actors;
  const walk = stage.walk;

  // ---- the DOM ----
  const back = press(h("button", { class: "btn icon back", type: "button", "aria-label": "Back", html: ICONS.back }), () => ctx.back());
  cut(back, 5);
  sketch(back, 13);
  const leftBtn = h("button", { class: "ctl dir", type: "button", "aria-label": "Walk left", html: ICONS.left });
  const rightBtn = h("button", { class: "ctl dir", type: "button", "aria-label": "Walk right", html: ICONS.right });
  const jumpBtn = h("button", { class: "ctl jump", type: "button", "aria-label": "Jump", html: ICONS.jump });
  const sigBtn = h("button", { class: "ctl sig", type: "button", "aria-label": "Signature move", html: ICONS.flourish });
  const runBtn = press(h("button", { class: "ctl run", type: "button", "aria-pressed": "false", "aria-label": "Run", html: `${ICONS.run}<span>Run</span>` }), () => setRun(!runToggle));
  const hint = h("p", { class: "hint" });
  const el = h(
    "section",
    { class: "screen stroll", "data-for": "stroll", "aria-label": "Stroll" },
    h("div", { class: "topbar" }, back),
    hint,
    h("div", { class: "pad", role: "group", "aria-label": "Walk" }, leftBtn, rightBtn),
    h("div", { class: "acts", role: "group", "aria-label": "Actions" }, runBtn, sigBtn, jumpBtn),
  );
  const padL = holdButton(leftBtn, { onDown: () => haptic(10) });
  const padR = holdButton(rightBtn, { onDown: () => haptic(10) });
  let jumpQueued = false, sigQueued = false;
  holdButton(jumpBtn, { onDown: () => ((jumpQueued = true), haptic(12)) });
  holdButton(sigBtn, { onDown: () => ((sigQueued = true), haptic(12)) });

  // ---- state ----
  let hero = actors[0], followers = actors.slice(1), facing = 1, held = 0, still = 0, runToggle = false, active = false, time = 0, hintTimer = 0;
  let camLead = 0, camY = 0;
  const pos = { x: 0, y: 0, z: 0 }, look = { x: 0, y: 0, z: 0 };
  // The hero's recent path: time, x, signed speed, facing, and whether he took off then.
  const hist = { t: new Float64Array(HISTORY), x: new Float64Array(HISTORY), v: new Float64Array(HISTORY), f: new Int8Array(HISTORY), jump: new Uint8Array(HISTORY), head: 0, count: 0 };
  const fState = [0, 1].map(() => ({ facing: 1, hopAt: -1 }));
  const sample = { x: 0, v: 0, f: 1 };

  function setRun(on) {
    runToggle = on;
    runBtn.setAttribute("aria-pressed", String(on));
  }

  function record(jumped) {
    const k = hist.head;
    hist.t[k] = time;
    hist.x[k] = hero.x;
    hist.v[k] = facing * hero.speed;
    hist.f[k] = facing;
    hist.jump[k] = jumped ? 1 : 0;
    hist.head = (k + 1) % HISTORY;
    hist.count = Math.min(HISTORY, hist.count + 1);
  }

  /** Where the hero was `delay` seconds ago (the newest sample at or before then). */
  function past(delay) {
    const when = time - delay;
    let k = (hist.head - 1 + HISTORY) % HISTORY;
    for (let n = 0; n < hist.count; n++) {
      if (hist.t[k] <= when || n === hist.count - 1) break;
      k = (k - 1 + HISTORY) % HISTORY;
    }
    sample.x = hist.x[k];
    sample.v = hist.v[k];
    sample.f = hist.f[k];
    return k;
  }

  /** Did the hero take off between `delay` seconds ago and the frame before? */
  function jumpedAround(delay, dt) {
    const when = time - delay;
    for (let n = 0, k = (hist.head - 1 + HISTORY) % HISTORY; n < hist.count; n++, k = (k - 1 + HISTORY) % HISTORY) {
      if (hist.t[k] < when - dt) return false;
      if (hist.jump[k] && hist.t[k] <= when) return true;
    }
    return false;
  }

  /** Start the stroll with `leader` in front at x and the others behind, everyone facing right. */
  function setUp(leader, x = START_X) {
    hero = actors[leader] || actors[0];
    followers = actors.filter((a) => a !== hero);
    facing = 1;
    held = still = 0;
    camLead = 0.9;
    camY = 0;
    hist.head = hist.count = 0;
    for (const a of actors) {
      a.control = "manual";
      a.showClip = null;
      a.cancel();
      a.dimTarget = 1;
      a.dim = 1;
      a.applyLook();
    }
    hero.place(clampX(x), walk.z, Math.PI / 2);
    followers.forEach((f, i) => {
      f.place(clampX(hero.x - FOLLOW_GAP[i]), FOLLOW_Z[i], Math.PI / 2);
      fState[i].facing = 1;
      fState[i].hopAt = -1;
    });
    hero.onLand = () => haptic(14);
    record(false);
  }

  const clampX = (x, margin = 0.55) => Math.max(walk.minX + margin, Math.min(walk.maxX - margin, x));

  function steerHero(dt) {
    const keys = ctx.keys;
    const left = padL.held || keys.held("ArrowLeft", "KeyA"), right = padR.held || keys.held("ArrowRight", "KeyD");
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    held = dir ? held + dt : 0;
    const running = runToggle || keys.held("ShiftLeft", "ShiftRight") || held > RUN_AFTER;
    if (keys.take("Space", "ArrowUp", "KeyW")) jumpQueued = true;
    if (keys.take("KeyE")) sigQueued = true;
    if (keys.take("KeyR")) setRun(!runToggle);
    let jumped = false;
    if (jumpQueued) {
      jumpQueued = false;
      if (hero.mode === "ground") jumped = hero.jump(HERO_JUMP);
    }
    if (sigQueued) {
      sigQueued = false;
      if (hero.mode === "ground" && hero.act("signature")) {
        // The others react when they are close and standing.
        followers.forEach((f, i) => {
          if (f.speed < 0.2 && Math.abs(f.x - hero.x) < 4) setTimeout(() => active && f.mode === "ground" && !f.action && f.speed < 0.2 && f.act("cheer"), 380 + 260 * i);
        });
      }
    }
    if (dir || hero.speed > 0.05) hint.classList.add("gone");

    // Reversing: brake to a near stop, then turn round (in the air: turn at once, losing pace).
    let target = 0, brake = 8;
    if (dir && dir !== facing) {
      if (hero.mode === "air") {
        facing = dir;
        hero.speed *= 0.4;
      } else if (hero.speed < 0.4) facing = dir;
      else brake = 15;
    }
    if (dir === facing) target = running ? hero.gaitSpeed.run : hero.gaitSpeed.walk;
    if (hero.action && dir) hero.cancel(); // walking off cuts the flourish short
    const stepX = hero.locomote(dt, target, running ? 5.5 : 4.5, brake) * facing;
    const x = clampX(hero.x + stepX);
    if (x !== hero.x + stepX && hero.mode === "ground") hero.speed = 0; // at the end of the lane
    hero.x = x;
    // Face the way he goes; three-quarters to the camera once he has stood still a moment.
    still = hero.speed < 0.05 && hero.mode === "ground" && !dir ? still + dt : 0;
    hero.turnTo(facing * (still > 0.6 ? STAND_YAW : Math.PI / 2), 16, dt, false);
    record(jumped);
  }

  function steerFollowers(dt) {
    followers.forEach((f, i) => {
      const s = fState[i];
      past(FOLLOW_DELAY[i]);
      // A spot behind where the hero was going, and his pace then, plus a pull toward the spot.
      const spot = clampX(sample.x - sample.f * FOLLOW_GAP[i], 0.4);
      const err = spot - f.x;
      let v = sample.v + 1.7 * err;
      const heroStill = Math.abs(sample.v) < 0.08 && hero.speed < 0.08;
      if (heroStill && Math.abs(err) < 0.45) v = 0; // close enough: stand
      if (Math.abs(err) < 0.1 && Math.abs(sample.v) < 0.3) v = 0;
      const max = f.gaitSpeed.run * 1.12;
      v = Math.max(-max, Math.min(max, v));
      // Turn round only when nearly stopped (like the hero), braking first.
      const want = Math.sign(v);
      let target = Math.abs(v), brake = 7;
      if (want && want !== s.facing && Math.abs(v) > 0.12) {
        if (f.speed < 0.35) s.facing = want;
        else {
          target = 0;
          brake = 11;
        }
      } else if (want !== s.facing) target = 0;
      if (f.action && target > 0.3) f.cancel();
      // Hop when the hero hopped, a moment later.
      if (jumpedAround(FOLLOW_DELAY[i] + 0.12, dt) && f.mode === "ground") f.jump(FOLLOW_JUMP);
      const step = f.locomote(dt, target, 5, brake) * s.facing;
      f.x = clampX(f.x + step, 0.35);
      // Facing: the way they go, else three-quarters toward the hero (or the camera when on top of him).
      const toHero = hero.x - f.x;
      const yaw = f.speed > 0.08 || target > 0.08 ? s.facing * Math.PI / 2 : Math.abs(toHero) < 0.3 ? 0 : Math.sign(toHero) * STAND_YAW;
      f.turnTo(yaw, 9, dt, false);
    });
  }

  function aim(dt, smooth) {
    // Lead the way he walks (more when he moves), and rise a little with his jumps. On a tall
    // (portrait) screen the camera backs off along its line of sight and leads less, so the two
    // behind him stay in the picture.
    const aspect = Math.max(0.3, window.innerWidth / Math.max(1, window.innerHeight));
    const back = Math.min(2, Math.max(1, 1.1 / aspect));
    const pace = Math.min(1, hero.speed / Math.max(0.1, hero.gaitSpeed.walk));
    const wantLead = facing * (0.45 + 0.85 * pace) * Math.min(1, aspect * 1.2);
    camLead += (wantLead - camLead) * (1 - Math.exp(-dt * 1.6));
    camY += (hero.y * 0.35 - camY) * (1 - Math.exp(-dt * 4));
    const v = STAGE_VIEWS.side;
    const cx = Math.max(walk.minX + 1.4, Math.min(walk.maxX - 1.4, hero.x + camLead));
    look.x = cx + v.target[0];
    look.y = v.target[1] + camY;
    look.z = v.target[2];
    pos.x = look.x + (v.position[0] - v.target[0]) * back;
    pos.y = look.y + (v.position[1] - v.target[1]) * back;
    pos.z = look.z + (v.position[2] - v.target[2]) * back;
    director.aim(pos, look, v.fov, { smooth });
  }

  return {
    name: "stroll",
    el,
    enter(params = {}) {
      active = true;
      time = 0;
      hintTimer = 0;
      setRun(false);
      const leader = Number.isInteger(params.c) && CAST[params.c] ? params.c : 0;
      setUp(leader, params.x ?? START_X);
      hint.textContent = matchMedia("(pointer: coarse)").matches
        ? "Hold ▶ to walk, keep holding to run"
        : "← → to walk, hold to run · Space to jump · E for a flourish";
      hint.classList.remove("gone");
      aim(0, 0.3);
      director.snap();
    },
    exit() {
      active = false;
      padL.release();
      padR.release();
      jumpQueued = sigQueued = false;
      hero.onLand = null;
      for (const a of actors) {
        a.control = "auto";
        a.cancel();
      }
    },
    update(dt) {
      time += dt;
      hintTimer += dt;
      if (hintTimer > 7) hint.classList.add("gone");
      steerHero(dt);
      steerFollowers(dt);
      aim(dt, 0.28);
      document.body.dataset.heroX = hero.x.toFixed(2);
      document.body.dataset.heroY = hero.y.toFixed(2);
    },
    onBack() {
      ctx.go("title");
      return true;
    },
    /** Let go of every held control (the app was paused). */
    release() {
      padL.release();
      padR.release();
      ctx.keys.clear();
    },
    /** Move the hero (and his line) to x at once: for tests. */
    place(x) {
      setUp(hero.index, x);
      aim(0, 0.28);
      director.snap();
    },
    get state() {
      return {
        hero: { key: hero.key, x: hero.x, y: hero.y, speed: hero.speed, facing, mode: hero.mode, clip: hero.anim.current, yaw: hero.yaw },
        followers: followers.map((f) => ({ key: f.key, x: f.x, y: f.y, speed: f.speed, mode: f.mode, clip: f.anim.current, yaw: f.yaw })),
        run: runToggle,
        walk: { minX: walk.minX, maxX: walk.maxX },
      };
    },
  };
}
