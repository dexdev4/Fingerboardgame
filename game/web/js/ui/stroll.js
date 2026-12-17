// The stroll: a taste of the side-scroller. The camera looks side-on along the lane and follows
// the hero (leading a little in the way he walks); the other two follow behind in a loose line.
//
// The hero: hold left or right to walk, keep holding (or toggle Run, or hold Shift) to break
// into a run; let go and he slows to a stop. Reversing brakes, then turns him round past the
// camera in a quick turn. At either end of the lane (a closed field gate) he stops and, after a
// moment, turns to the camera. Jump is a ballistic arc (jump → fall → land clips; the figure
// itself is lifted, the animator keeps the hips on the ground); a press is kept for
// JUMP_BUFFER s, so pressing just before touching down hops again at once. Signature plays his
// flourish. Every gait plays at ground speed / anim.speedOf(gait), so feet do not slide.
//
// The followers: each aims for a spot behind where the hero was a moment ago (a little delay,
// more for the second one), at their own gait: they walk, hurry, run to catch up when left
// behind, hop when he hops, idle when he stops and turn to look at him. They walk a little
// further back on the lane (z), so they can pass him when he turns round; one that stands over
// his screen x-range then drops a value step and loses its rim (dress.setDim, the bible's
// overlap dim), so the hero stays on top.
//
// Controls: on-screen pad (bottom left), jump and signature (bottom right), Run toggle (top
// right); keyboard: arrows or A/D, Space/W/↑ to jump, E for the signature, Shift to run, R to
// toggle Run. The on-screen controls never keep the keyboard focus (a click on Run must not
// make the next Space press Run again), and none of them act once the screen has been left.
// body[data-hero-x] / [data-hero-y] (m, 2 decimals) are kept up to date for the browser test.

import { CAST } from "../chars/cast.js";
import { STAGE_VIEWS } from "../world/stage.js";
import { holdButton, haptic } from "../engine/input.js";
import { h, cut, sketch, press, ICONS } from "./dom.js";

/** Where the stroll starts (x: in the open between the churchyard gate and the lantern post), and the followers' places on the lane behind the path (z). */
const START_X = -10;
const FOLLOW_Z = [-0.42, -0.86];
/** Each follower's gap behind the hero (m) and how far behind in time it follows (s). */
const FOLLOW_GAP = [1.35, 2.7];
const FOLLOW_DELAY = [0.3, 0.45];
/** How long a jump press is kept for (s) when he cannot take off yet. */
const JUMP_BUFFER = 0.2;
/** How close (m) the hero and the followers may come to the ends of the lane. */
const HERO_MARGIN = 0.55, FOLLOW_MARGIN = 0.35;
/** The camera stops this far (m) inside the ends of the lane, so the gate that closes it is near the edge of the picture. */
const CAMERA_MARGIN = 3;
/** The hero's take-off speed (m/s) and the followers' smaller hops. */
const HERO_JUMP = 6.4, FOLLOW_JUMP = 4.6;
/** Where a follower's shadow head looks (the hero's chest, reused every frame). */
const LOOK = { x: 0, y: 1.2, z: 0 };
/** A follower closer than this (m, along the lane) to the hero overlaps him on screen and dims. */
const OVERLAP = 0.6;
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
  const back = press(h("button", { class: "btn icon back", type: "button", "aria-label": "Back", html: ICONS.back }), () => active && ctx.back());
  cut(back, 5);
  sketch(back, 13);
  const leftBtn = h("button", { class: "ctl dir", type: "button", "aria-label": "Walk left", html: ICONS.left });
  const rightBtn = h("button", { class: "ctl dir", type: "button", "aria-label": "Walk right", html: ICONS.right });
  const jumpBtn = h("button", { class: "ctl jump", type: "button", "aria-label": "Jump", html: ICONS.jump });
  const sigBtn = h("button", { class: "ctl sig", type: "button", "aria-label": "Signature move", html: ICONS.flourish });
  const runBtn = press(h("button", { class: "ctl run", type: "button", "aria-pressed": "false", "aria-label": "Run", html: `${ICONS.run}<span>Run</span>` }), () => active && setRun(!runToggle));
  const hint = h("p", { class: "hint" });
  const el = h(
    "section",
    { class: "screen stroll", "data-for": "stroll", "aria-label": "Stroll" },
    h("div", { class: "topbar" }, back),
    h("div", { class: "run-corner" }, runBtn),
    hint,
    h("div", { class: "pad", role: "group", "aria-label": "Walk" }, leftBtn, rightBtn),
    h("div", { class: "acts", role: "group", "aria-label": "Actions" }, sigBtn, jumpBtn),
  );
  // A mouse press does not move the keyboard focus onto a control, and a pointer click lets go
  // of it, so Space and Enter always reach the game (keyboard users can still tab to them).
  for (const b of [back, leftBtn, rightBtn, jumpBtn, sigBtn, runBtn]) {
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => e.detail > 0 && b.blur());
  }
  const padL = holdButton(leftBtn, { onDown: () => active && haptic(10) });
  const padR = holdButton(rightBtn, { onDown: () => active && haptic(10) });
  let jumpAt = -1, sigQueued = false;
  holdButton(jumpBtn, { onDown: () => active && ((jumpAt = time), haptic(12)) });
  holdButton(sigBtn, { onDown: () => active && ((sigQueued = true), haptic(12)) });

  // ---- state ----
  let hero = actors[0], followers = actors.slice(1), facing = 1, held = 0, still = 0, runToggle = false, active = false, time = 0, hintTimer = 0;
  let camLead = 0, camY = 0, shownX = NaN, shownY = NaN;
  const cheerTimers = [];
  const pos = { x: 0, y: 0, z: 0 }, look = { x: 0, y: 0, z: 0 };
  // The hero's recent path: time, x, signed speed, facing, and whether he took off then.
  const hist = { t: new Float64Array(HISTORY), x: new Float64Array(HISTORY), v: new Float64Array(HISTORY), f: new Int8Array(HISTORY), jump: new Uint8Array(HISTORY), head: 0, count: 0 };
  const fState = [0, 1].map(() => ({ facing: 1, hopAt: -1, overlap: 0 }));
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
      a.figure.dress?.setDim?.(0);
    }
    hero.place(clampX(x), walk.z, Math.PI / 2);
    for (let i = 0; i < followers.length; i++) {
      followers[i].place(clampX(hero.x - FOLLOW_GAP[i]), FOLLOW_Z[i], Math.PI / 2);
      fState[i].facing = 1;
      fState[i].hopAt = -1;
      fState[i].overlap = 0;
    }
    hero.onLand = () => haptic(14);
    record(false);
  }

  const clampX = (x, margin = HERO_MARGIN) => Math.max(walk.minX + margin, Math.min(walk.maxX - margin, x));
  /** Is x up against the end of the lane in the direction `dir` (±1)? */
  const atEnd = (x, dir, margin) => (dir < 0 && x <= walk.minX + margin + 1e-3) || (dir > 0 && x >= walk.maxX - margin - 1e-3);

  /** The others cheer the hero's flourish once it has peaked (unless they have moved on). */
  function cheerLater(f, ms) {
    cheerTimers.push(
      setTimeout(() => {
        if (active && f.mode === "ground" && !f.action && f.speed < 0.2) f.act("cheer");
      }, ms),
    );
  }

  function steerHero(dt) {
    const keys = ctx.keys;
    const left = padL.held || keys.held("ArrowLeft", "KeyA"), right = padR.held || keys.held("ArrowRight", "KeyD");
    const dir = (right ? 1 : 0) - (left ? 1 : 0);
    held = dir ? held + dt : 0;
    const running = runToggle || keys.held("ShiftLeft", "ShiftRight") || held > RUN_AFTER;
    if (keys.take("Space", "ArrowUp", "KeyW")) jumpAt = time;
    if (keys.take("KeyE")) sigQueued = true;
    if (keys.take("KeyR")) setRun(!runToggle);
    // A jump press waits a moment for him to be able to take off (on the ground, or landing).
    let jumped = false;
    if (jumpAt >= 0) {
      if (time - jumpAt > JUMP_BUFFER) jumpAt = -1;
      else if (hero.jump(HERO_JUMP)) {
        jumped = true;
        jumpAt = -1;
      }
    }
    if (sigQueued) {
      sigQueued = false;
      if (hero.mode === "ground" && hero.act("signature")) {
        // The others react when they are close and standing, just after his flourish peaks
        // (the clip's `peak` mark), one after the other.
        const peak = hero.anim.info("signature")?.marks?.peak ?? 1;
        for (let i = 0; i < followers.length; i++) {
          const f = followers[i];
          if (f.speed < 0.2 && Math.abs(f.x - hero.x) < 4) cheerLater(f, 1000 * peak + 150 + 300 * i);
        }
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
    // Up against the end of the lane: he stops there (no walking on the spot against the gate).
    const blocked = hero.mode !== "air" && atEnd(hero.x, facing, HERO_MARGIN);
    if (blocked) target = 0;
    if (hero.action && dir && !blocked) hero.cancel(); // walking off cuts the flourish short
    const stepX = hero.locomote(dt, target, running ? 5.5 : 4.5, brake) * facing;
    const x = clampX(hero.x + stepX);
    if (x !== hero.x + stepX && hero.mode === "ground") hero.speed = 0; // reached the end of the lane
    hero.x = x;
    // Face the way he goes; three-quarters to the camera once he has stood still a moment.
    still = hero.speed < 0.05 && hero.mode === "ground" && (!dir || blocked) ? still + dt : 0;
    hero.turnTo(facing * (still > 0.6 ? STAND_YAW : Math.PI / 2), 16, dt, false);
    record(jumped);
  }

  function steerFollowers(dt) {
    for (let i = 0; i < followers.length; i++) {
      const f = followers[i], s = fState[i];
      past(FOLLOW_DELAY[i]);
      // A spot behind where the hero was going, and his pace then, plus a pull toward the spot.
      const spot = clampX(sample.x - sample.f * FOLLOW_GAP[i], FOLLOW_MARGIN + 0.05);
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
      if (f.mode !== "air" && atEnd(f.x, s.facing, FOLLOW_MARGIN)) target = 0; // no walking on the spot at the end
      if (f.action && target > 0.3) f.cancel();
      // Hop when the hero hopped, a moment later.
      if (jumpedAround(FOLLOW_DELAY[i] + 0.12, dt) && f.mode === "ground") f.jump(FOLLOW_JUMP);
      const step = f.locomote(dt, target, 5, brake) * s.facing;
      const fx = clampX(f.x + step, FOLLOW_MARGIN);
      if (fx !== f.x + step && f.mode === "ground") f.speed = 0;
      f.x = fx;
      // Facing: the way they go, else three-quarters toward the hero (or the camera when on top of him).
      const toHero = hero.x - f.x;
      const yaw = f.speed > 0.08 || target > 0.08 ? s.facing * Math.PI / 2 : Math.abs(toHero) < 0.3 ? 0 : Math.sign(toHero) * STAND_YAW;
      f.turnTo(yaw, 9, dt, false);
      // Over the hero on screen (they walk behind him): a value step down and no rim.
      s.overlap += ((Math.abs(toHero) < OVERLAP ? 1 : 0) - s.overlap) * (1 - Math.exp(-dt * 6));
      f.figure.dress?.setDim?.(s.overlap);
      // A shadow with a head of its own turns to the hero first (Woolgather's wolf) when he is near.
      if (f.anim.acting) {
        LOOK.x = hero.x;
        LOOK.z = walk.z;
        f.anim.acting.lookAt(Math.abs(toHero) < 3 ? LOOK : null);
      }
    }
  }

  function aim(dt, smooth) {
    // Lead the way he walks (more when he moves), and rise a little with his jumps. On a tall
    // (portrait) screen the camera backs off along its line of sight and leads less, so the two
    // behind him stay in the picture.
    const aspect = Math.max(0.3, window.innerWidth / Math.max(1, window.innerHeight));
    const back = Math.min(2, Math.max(1, 1.1 / aspect));
    // Running, the lead is held to 0.9 m on phone-shaped screens, so the second follower is
    // not cut by the edge of the picture.
    const pace = Math.min(1, hero.speed / Math.max(0.1, hero.gaitSpeed.walk));
    const lead = Math.min(0.45 + 0.85 * pace, aspect <= 2.2 ? 0.9 : 1.3);
    const wantLead = facing * lead * Math.min(1, aspect * 1.2);
    camLead += (wantLead - camLead) * (1 - Math.exp(-dt * 1.6));
    camY += (hero.y * 0.35 - camY) * (1 - Math.exp(-dt * 4));
    const v = STAGE_VIEWS.side;
    const cx = Math.max(walk.minX + CAMERA_MARGIN, Math.min(walk.maxX - CAMERA_MARGIN, hero.x + camLead));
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
      jumpAt = -1;
      sigQueued = false;
      shownX = shownY = NaN;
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
      jumpAt = -1;
      sigQueued = false;
      while (cheerTimers.length) clearTimeout(cheerTimers.pop());
      hero.onLand = null;
      for (const a of actors) {
        a.control = "auto";
        a.cancel();
        a.anim.acting?.lookAt(null); // the shadow's head stops looking for the hero
        a.figure.dress?.setDim?.(0);
      }
    },
    update(dt) {
      time += dt;
      hintTimer += dt;
      if (hintTimer > 7) hint.classList.add("gone");
      steerHero(dt);
      steerFollowers(dt);
      aim(dt, 0.28);
      // For the browser test: written only when the shown value changes (no strings per frame).
      const rx = Math.round(hero.x * 100), ry = Math.round(hero.y * 100);
      if (rx !== shownX) document.body.dataset.heroX = ((shownX = rx) / 100).toFixed(2);
      if (ry !== shownY) document.body.dataset.heroY = ((shownY = ry) / 100).toFixed(2);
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
        jumpQueued: jumpAt >= 0,
      };
    },
  };
}
