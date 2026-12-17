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
// The followers keep the bible's formation (section 4, FORMATION): Pomp leads 1.2 m ahead of
// the hero in the camera-near lane and Old Woolgather trails 1.5 m behind in the far lane
// (anyone else falls in behind). Their places are measured from where the hero is now; each
// reacts a moment late (its own delay: they set off, stop, turn and change gait one after the
// other), going at his pace of a moment ago plus a pull toward its place, then makes up the
// distance (WALK_CATCH, RUN_CATCH). They move in his gait of a moment ago (Actor.gaitLock):
// they walk when he walks, at his pace (never a run beside a walking hero: Pomp's suit carries
// him in a glide, Actor.glides; Woolgather's long stride plays at most WALK_PLAY × its own
// pace), run when he runs, stand when he stops and turn to look at him; only one left well short
// of its place hurries there at a run. None goes faster than lets it stop by its place should
// the hero stop now (ARRIVE), nor does a step carry it further past its place than it was (a long
// frame), and one a little past its place stands rather than turning round (OVERRUN); once he
// stands they step onto their places (SETTLE): at rest none overlaps him.
// When he turns round, the one that was behind stands aside and lets him pass before falling in
// again, and the one ahead hurries past him to lead; standing still, a turn alone does not send
// them round him. They hop when he hops. One that stands over his screen x-range (their x-ranges
// from each figure's reach in front and behind, as turned) drops a value step and loses its rim
// (dress.setDim, the bible's overlap dim), so the hero stays on top.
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

/** Where the stroll starts (x: in the open between the churchyard gate and the lantern post). */
const START_X = -10;
/**
 * The formation (character bible section 4, "Formation and overlap"), by cast key: `gap` is the
 * place along the lane from the hero (m; + ahead of him in the way he goes, − behind), `z` the
 * lane (+ toward the camera; the hero walks at stage.walk.z), `delay` how late it reacts (s),
 * `quick` how much faster than the others it gets up to speed.
 * Anyone not listed falls in behind (FALL_IN); a second one on the same side keeps FORMATION_STEP
 * further off.
 */
const FORMATION = {
  pomp: { gap: 1.2, z: 0.45, delay: 0.08, quick: 1.5 }, // ahead: quick off the mark, so the hero never walks into him
  woolgather: { gap: -1.5, z: -0.8, delay: 0.3, quick: 1.5 }, // the last to react, then a lurch: a lag he can walk off
};
const FALL_IN = { gap: -1.4, z: -0.4, delay: 0.3, quick: 1 };
const FORMATION_STEP = 1.4;
/** A follower further than this from its place (m) hurries there at a run (more while the hero stands). */
const HURRY = 1.0, HURRY_STILL = 2.5;
/** A follower walking keeps up to this × the hero's walking pace (catching up a little), its steps at most WALK_PLAY × their own speed. */
const WALK_CATCH = 1.2, WALK_PLAY = 1.4;
/** Running, up to this × the faster run (it reacts late, then makes the distance up). */
const RUN_CATCH = 1.25;
/** A follower that has gone this far (m) past its place stands rather than turning round to step back. */
const OVERRUN = 0.4;
/**
 * A follower goes at most √(v_place² + 2·ARRIVE·distance to its place) (m/s², the approach to a
 * place that stands): its real brake (9 in steerFollowers) is no softer than the hero's (8), so
 * it can stop by its place however hard he stops, and does not overrun it into him.
 */
const ARRIVE = 5;
/** When the hero stands, a follower goes on to its place until within SETTLE_END (m), at SETTLE_PACE (m/s) or more, and again once SETTLE off it: at rest they stand where the bible puts them. */
const SETTLE = 0.15, SETTLE_END = 0.03, SETTLE_PACE = 0.45;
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
/** A follower whose x-range overlaps the hero's by more than this (m) stands over him on screen and dims (the reach boxes are generous: their corners may touch). */
const OVERLAP = 0.12;
/** Half a figure's width (m), for its x-range when it faces the camera. */
const BODY_HALF = 0.22;
/** Holding a direction this long (s) breaks into a run. */
const RUN_AFTER = 0.85;
/** Facing when standing still: three-quarters toward the camera (radians from facing it). */
const STAND_YAW = 1.12;
/** The follower ahead of the hero, standing, turns only this far toward him (radians from facing the camera) and looks round at him. */
const LEAD_YAW = 0.42;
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
  // The hero's recent path: time, x, signed speed, facing, gait (0 standing, 1 walk, 2 run) and
  // whether he took off then.
  const hist = { t: new Float64Array(HISTORY), x: new Float64Array(HISTORY), v: new Float64Array(HISTORY), f: new Int8Array(HISTORY), g: new Uint8Array(HISTORY), jump: new Uint8Array(HISTORY), head: 0, count: 0 };
  const fState = [0, 1].map(() => ({ facing: 1, overlap: 0, hurry: false, settle: false, gap: 0, z: 0, delay: 0, quick: 1, spot: NaN }));
  const sample = { x: 0, v: 0, f: 1, g: 0 };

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
    hist.g[k] = hero.gait === "run" ? 2 : hero.gait === "idle" ? 0 : 1;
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
    sample.g = hist.g[k];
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
      a.gaitLock = null;
      a.cancel();
      a.dimTarget = 1;
      a.dim = 1;
      a.applyLook();
      a.figure.dress?.setDim?.(0);
    }
    hero.place(clampX(x), walk.z, Math.PI / 2);
    for (let i = 0; i < followers.length; i++) {
      const slot = FORMATION[followers[i].key] || FALL_IN, s = fState[i];
      s.gap = slot.gap;
      s.z = slot.z;
      s.delay = slot.delay;
      s.quick = slot.quick;
      // Two on the same side: the later one keeps further off, in a lane of its own.
      for (let j = 0; j < i; j++) {
        if (Math.sign(fState[j].gap) === Math.sign(s.gap) && Math.abs(fState[j].gap - s.gap) < FORMATION_STEP) {
          s.gap = fState[j].gap + Math.sign(s.gap) * FORMATION_STEP;
          if (Math.abs(fState[j].z - s.z) < 0.3) s.z = fState[j].z - 0.4;
        }
      }
      s.facing = 1;
      s.overlap = 0;
      s.hurry = s.settle = false;
      s.spot = NaN; // where its place was last frame
      followers[i].gaitLock = null;
      followers[i].place(clampX(hero.x + s.gap, FOLLOW_MARGIN + 0.05), walk.z + s.z, Math.PI / 2);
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

  /**
   * One end of an actor's x-range on screen (side +1 the right end, −1 the left): its reach in
   * front and behind as it is turned, plus half a body's width as it turns toward the camera.
   */
  const extent = (a, side) => {
    const k = Math.sin(a.yaw), r = a.reach;
    return a.x + side * ((k * side > 0 ? r.front : r.back) * Math.abs(k) + BODY_HALF * Math.abs(Math.cos(a.yaw)));
  };

  function steerFollowers(dt) {
    for (let i = 0; i < followers.length; i++) {
      const f = followers[i], s = fState[i];
      past(s.delay);
      // Its place: the formation's gap from where the hero is now, along the way he was facing
      // a moment ago (so it changes sides only once the follower has seen him turn). It moves
      // with him (spotV). The follower goes at his pace of a moment ago (so it sets off and
      // stops a little after him), plus a pull toward its place, but never faster than its
      // place moves now while it is past it: no walking on toward him at his old pace.
      const spot = clampX(hero.x + sample.f * s.gap, FOLLOW_MARGIN + 0.05);
      const spotV = facing * hero.speed; // how fast its place moves
      const err = spot - f.x;
      const heroStill = Math.abs(sample.v) < 0.08 && hero.speed < 0.08;
      let pace = sample.v;
      if (pace * err < 0) pace = Math.sign(pace) * Math.min(Math.abs(pace), Math.max(0, spotV * Math.sign(pace)));
      let v = pace + 1.7 * err;
      // He is coming back toward it (he turned round): it stands aside and lets him pass, and
      // falls in once its place (behind him) has come to it. Already going his way, it is only a
      // little ahead of its place: it slows instead (it stops only 0.6 m ahead).
      const along = f.speed > 0.1 && s.facing * sample.v > 0;
      const passing = sample.v * err < 0 && Math.abs(sample.v) > 0.3 && Math.abs(err) > (along ? 0.6 : 0.05);
      // Standing, he only turned: it keeps the place it has on the other side of him.
      const mirrored = heroStill && Math.abs(clampX(hero.x - sample.f * s.gap, FOLLOW_MARGIN + 0.05) - f.x) < 0.6;
      if (passing || mirrored) v = 0;
      // He stands: it goes on to its place (from wherever it stopped, or once moved off it),
      // then stands there. A little past it (OVERRUN), it stands where it is rather than
      // turning round to step back.
      if (passing || mirrored) s.settle = false;
      else if (!heroStill || Math.abs(err) > SETTLE) s.settle = true;
      else if (Math.abs(err) < SETTLE_END) s.settle = false;
      if (heroStill) v = s.settle ? Math.sign(err) * Math.max(SETTLE_PACE, Math.abs(v)) : 0;
      else if (Math.abs(sample.v) < 0.08) v = 0; // he has set off: it reacts a moment later
      else if (Math.abs(err) < 0.1 && Math.abs(sample.v) < 0.3) v = 0; // setting off: no creeping
      // A little past its place (behind it as it faces), it stands rather than turning round,
      // unless that leaves it over the hero.
      if (v * s.facing < 0 && err * s.facing < 0 && Math.abs(err) < OVERRUN && s.overlap < 0.5) v = 0;
      // No faster than lets it stop by its place braking at ARRIVE, should the place (the hero)
      // stop now as hard as he can: it must not overrun it, into the hero. Nor past it in one frame.
      if (v) {
        const d = Math.sign(v), left = Math.max(0, err * d), sv = Math.max(0, spotV * d);
        const cap = Math.min(Math.sqrt(sv * sv + 2 * ARRIVE * left), sv + left / Math.max(dt, 1e-3));
        if (Math.abs(v) > cap) v = d * cap;
      }
      // His gait of a moment ago; a run only to catch up when well short of its place.
      if (!passing && !mirrored && Math.abs(err) > (heroStill ? HURRY_STILL : HURRY)) s.hurry = true;
      else if (passing || mirrored || Math.abs(err) < 0.35) s.hurry = false;
      const run = sample.g === 2 || s.hurry;
      f.gaitLock = run ? "run" : "walk";
      // Walking, its steps play at most WALK_PLAY × their own pace (Woolgather's stride is long
      // enough for that to keep up with the hero, at about 1.33×, and make up a little ground); a
      // figure that glides (Pomp) has no cap.
      const max = run
        ? Math.max(f.gaitSpeed.run, hero.gaitSpeed.run) * RUN_CATCH
        : Math.min(Math.max(f.gaitSpeed.walk, hero.gaitSpeed.walk) * WALK_CATCH, f.glides ? Infinity : Math.max(f.gaitSpeed.walk * WALK_PLAY, hero.gaitSpeed.walk));
      v = Math.max(-max, Math.min(max, v));
      // Turn round only when nearly stopped (like the hero), braking first.
      const want = Math.sign(v);
      let target = Math.abs(v), brake = 9;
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
      if (jumpedAround(s.delay + 0.12, dt) && f.mode === "ground") f.jump(FOLLOW_JUMP);
      let step = f.locomote(dt, target, (run ? 5 : 4) * s.quick, brake) * s.facing;
      // Following its place, it goes no further past it than it was: a long frame, or a place
      // that slows quicker than it brakes, must not carry it on past (OVERRUN would then leave it
      // standing there). It keeps pace with the place instead.
      const adv = (spot - s.spot) * s.facing, before = (f.x - s.spot) * s.facing;
      if (step * s.facing > 0 && adv >= 0 && before < OVERRUN) {
        const most = Math.max(0, -before) + adv;
        if (step * s.facing > most) {
          step = most * s.facing;
          f.speed = most / dt;
        }
      }
      s.spot = spot;
      const fx = clampX(f.x + step, FOLLOW_MARGIN);
      if (fx !== f.x + step && f.mode === "ground") f.speed = 0;
      f.x = fx;
      // Facing: the way they go, else three-quarters toward the hero (or the camera when on top of
      // him). The one ahead turns less (LEAD_YAW) and looks round at him: turned fully, it would
      // show the camera its lesser left side, the ladle hand hidden behind the belly.
      const toHero = hero.x - f.x;
      const yaw = f.speed > 0.08 || target > 0.08 ? s.facing * Math.PI / 2 : Math.abs(toHero) < 0.3 ? 0 : Math.sign(toHero) * (s.gap > 0 ? LEAD_YAW : STAND_YAW);
      f.turnTo(yaw, 9, dt, false);
      // Over the hero on screen (passing him, or stopped by the end of the lane): a value step
      // down and no rim.
      const over = Math.min(extent(hero, 1), extent(f, 1)) - Math.max(extent(hero, -1), extent(f, -1));
      s.overlap += ((over > OVERLAP ? 1 : 0) - s.overlap) * (1 - Math.exp(-dt * 6));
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
        a.gaitLock = null;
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
        followers: followers.map((f, i) => ({ key: f.key, x: f.x, y: f.y, z: f.z, speed: f.speed, mode: f.mode, clip: f.anim.current, yaw: f.yaw, overlap: fState[i].overlap, glides: f.glides })),
        run: runToggle,
        walk: { minX: walk.minX, maxX: walk.maxX },
        jumpQueued: jumpAt >= 0,
      };
    },
  };
}
