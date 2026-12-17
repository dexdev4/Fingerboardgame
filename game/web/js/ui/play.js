// The play screen: the first level, "The Last Field" (design.md §9), played. The game itself is
// the fixed-step simulation in play/ (sim.js: Stook, the Unburied, the lamps, the gate); this
// screen feeds it the controls, runs it at 1/60 s a step (an accumulator, at most MAX_STEPS steps a
// frame) and shows it: Stook and the zombies as troupe actors on the screen's own stage (the
// fallow layout of world/stage.js), each driven to where the simulation puts it and playing the
// clip its state asks for (heroPresentation, foePresentation: `at` and `armFade` passed through,
// never decided here), the camera (design.md §10), the detection markers (ui/marks.js), the
// touch controls (ui/playpad.js) and the keyboard (design.md §3.2), the haptics, the pause card,
// the death and relight lines on the curtain, the lamp-lit line and the end card.
//
// Gameplay is never driven from the view: no onDone, no marks. Clip time follows the simulation's:
// a one-shot starts at the `at` the sim gives (and stands there the frame it starts), then each
// actor's clip advances by the steps the frame ran (Actor.clipRate = steps × STEP / dt), so the
// clip's marks land on the frames where the sim does the thing. The hit stop (contract S6): an
// actor whose body the simulation holds frozen gets its clip time stood still for the steps it
// was frozen while the acting layer and the dress keep the real time, so the flame still
// flickers; the camera nudges 3 cm along the blow for 2 frames.
//
// Where the moves expect the view to place him (U5): from the plant through the post, the drops,
// the pull, the leap and Strike a Light his root faces the camera (yaw 0, the staff behind him)
// `posted`'s fit.fwd in front of the post's axis; pulling his staff he steps to it; a level post's
// foot, where the sim puts him at once, he is carried to in 0.15 s; lighting a lamp he turns to
// it, lifting the gate to the gate; grabbed, he faces the zombie, whose root the view brings
// GRAB_GAP from his (contract §2.2). acting.post holds where the sim's staff stands or lies (root
// space) and is let go at the leap's unhook. A drawn dodge carries the staff in both hands and a
// knockdown, roll or grab while drawn keeps it in his right hand (U5's `staff` and `held`
// carries, design §2.6).
//
// Zombies further than OFFSCREEN m from the camera's x are hidden and not posed; coming back they
// are posed for WARM frames before they show (no pop). There are no stand-in clips: a clip a
// figure lacks is a console error, listed in `missing` (the browser test fails on it), and the
// figure keeps what it was playing.
//
//   const play = createPlay(ctx)    ctx: main.js's, plus film, redraw(), pause(reason), resume(reason)
//   await play.build(progress)      the stage and the figures (once, behind the loading lantern)
//   play.scene, play.shadowMoves    what main.js draws, and when its shadow map must be redrawn
//   play.update(dt), play.post(dt)  every frame: before the director moves the camera, and after
//   play.test                       the browser test's hooks (main.js: window.game.test.play)

import * as THREE from "three";
import { createStage, STAGE_VIEWS } from "../world/stage.js";
import { makeFigure, castEntry } from "../chars/cast.js";
import { PROFILES } from "../chars/profiles.js";
import { makeEnemy, enemyEntry, ENEMY_KEY } from "../chars/enemies.js";
import { STAFF } from "../chars/staff.js";
import { createTroupe } from "./troupe.js";
import { createSim, SPARE_KEYS } from "../play/sim.js";
import { heroPresentation, HSTATE, STAFF_AT, NO_POST, OWN_POST } from "../play/hero.js";
import { foePresentation, ALERT, ACT } from "../play/brain.js";
import { HERO_FRAMES } from "../play/frames.js";
import { NUMBERS } from "../play/rules.js";
import { LEVEL1 } from "../play/level.js";
import { createMarks, MARK } from "./marks.js";
import { createPlaypad } from "./playpad.js";
import { h, cut, sketch, press } from "./dom.js";
import { haptic } from "../engine/input.js";

/** The fixed step (s) and the most steps one frame may run (a slow frame drops time beyond it). */
export const STEP = 1 / 60, MAX_STEPS = 5;
/** Zombies further than this from the camera's x (m) are hidden and not posed; coming back they are posed this many frames first. */
export const OFFSCREEN = 8, WARM = 2;
/** An aware zombie off screen within this far of Stook (m) gets a chevron at the screen's edge. */
const CHEVRON_WITHIN = 10;
/**
 * The chevrons' inset from the safe edges (CSS px): on the right, clear of the right thumb's arc
 * (Staff and Dodge reach 97 px in); their height follows the head, kept between the controls.
 */
const CHEVRON_IN_LEFT = 16, CHEVRON_IN_RIGHT = 104, CHEVRON_LOW = -0.1, CHEVRON_HIGH = 0.7;
/** The marker sits this far over the head bone (m): clear of the skull and the hat, so it never reads as a halo. */
const OVER_HEAD = 0.42;
/** Lanes: z eases at this rate (m/s), onto a post or his staff at POST_RATE; facing turns at this rate (rad/s). */
const LANE_RATE = 2, POST_RATE = 5, TURN_RATE = 12;
/** The view's step (m/s): onto a level post's foot and to his staff for the pull, then back to the sim's x. */
const STEP_IN = 4, STEP_OUT = 1.2;
/** Out of a drawn knockdown, roll or grab, `held` stays on this long (s) while that clip fades out under the next; a clip changed this recently may still show. */
const HANDOVER = 0.25, FADE_MAX = 0.3;
/** Stook's carry layers and the clips each acts over (profiles.js `carry`, U5). */
const OVER = {};
for (const [name, spec] of Object.entries(PROFILES[castEntry("stook").profile]?.carry || {})) if (spec?.over) OVER[name] = new Set(spec.over);
/** Whether carry layer `name` acts over clip `clip`. */
const overs = (name, clip) => !!name && !!OVER[name] && OVER[name].has(clip);
/** Grabbed, the zombie's root stands this far from his (m; contract §2.2, grabHold's hands at his shoulders). */
const GRAB_GAP = 0.55, GRAB_RATE = 3;
/** The camera's nudge along a blow when a hit stop starts (m, frames). */
const NUDGE = 0.03, NUDGE_FRAMES = 2;
/** The director's smoothing for the play camera (one object, made once). */
const AIM = { smooth: 0.28 };
/** The death curtain closes over the last 60 frames of the heap; the relight's line shows from this far into the hold. */
const CURTAIN_FROM = HERO_FRAMES.heap.total - 60, RELIGHT_LINE_AT = HERO_FRAMES.heap.total + 36;
/** "Lamp lit" stays up this long (frames); the end card comes this long after the last lamp is lit. */
const TOAST_FRAMES = 120, END_AFTER = 60;
/** Keyboard: a tap of C shorter than this (s) toggles the cup. */
const CUP_TAP = 0.25;
/** Grabbed, each press of the shake plays the 0.15 s `shake` jolt, then the struggle goes on. */
const SHAKE_S = 0.15;
/** Loops the actor plays as gaits (drive: the playback follows the ground speed). */
const GAITS = new Set(["idle", "walk", "run", "sneak", "shamble", "lurch"]);
const HALF_PI = Math.PI / 2, TAU = Math.PI * 2;
/** The states in which his root faces the camera, the staff or the post behind him (U5's hang clips). */
const FRONT = new Uint8Array(64);
for (const s of [HSTATE.PLANT, HSTATE.CLIMB, HSTATE.HOOK, HSTATE.POSTED, HSTATE.DROP, HSTATE.PULL, HSTATE.LEAP, HSTATE.STRIKE]) FRONT[s] = 1;
/** The leap lets go of the post here (frames): acting.post is cleared so the clip carries the staff out (U5). */
const LEAP_UNHOOK = HERO_FRAMES.leap.marks.unhook;

/**
 * @param {object} ctx  the app context from main.js
 */
export function createPlay(ctx) {
  const { view, director, camera, keys, query } = ctx;
  const body = document.body;

  // ---- the DOM: controls, the lamp-lit line, the pause card, the end card ----
  let active = false, menuOpen = false;
  const pad = createPlaypad({ active: () => active && !menuOpen, onPause: () => openMenu() });
  const toast = h("p", { class: "toast", hidden: true }, cut(h("span", {}, "Lamp lit"), 41, 3));
  const probe = h("div", { class: "edge-probe", "aria-hidden": "true" });

  const btn = (label, fn, primary = false, seed = 7) => {
    const b = press(h("button", { class: `btn big${primary ? " primary" : ""}`, type: "button" }, label), fn);
    cut(b, seed);
    sketch(b, seed + 19);
    return b;
  };
  const controlsList = h(
    "div",
    { class: "controls", hidden: true },
    h(
      "table",
      {},
      h("tr", {}, h("th", {}, ""), h("th", {}, "Touch"), h("th", {}, "Keys")),
      ...[
        ["Walk", "◀ ▶ (tap, then hold: run)", "← → or A D"],
        ["Run", "Run, top right", "Shift (hold) or R"],
        ["Cup the flame", "Cup (tap or hold)", "C"],
        ["Jump / leap off", "Jump", "Space, W or ↑"],
        ["Attack / Strike / shake", "Attack", "J or X"],
        ["Dodge (toward a foe: parry)", "Dodge", "K or Z; L parries"],
        ["Hide, light, lift, climb, drop", "Hands (hold to plant)", "E"],
        ["Draw or stow the staff", "Staff", "F"],
        ["Pause", "❚❚ top left, or Back", "Esc or P"],
      ].map(([what, touch, key]) => h("tr", {}, h("td", {}, what), h("td", {}, touch), h("td", {}, key))),
    ),
  );
  const resumeBtn = btn("Resume", () => closeMenu(), true, 3);
  const pauseCard = h(
    "div",
    { class: "card pause", role: "dialog", "aria-label": "Paused", hidden: true },
    h("p", { class: "card-title" }, "The night holds still"),
    h(
      "nav",
      { class: "card-actions" },
      resumeBtn,
      btn("Back to the last lamp", () => {
        closeMenu();
        if (sim) sim.relight();
      }, false, 5),
      btn("Controls", () => {
        controlsList.hidden = !controlsList.hidden;
      }, false, 9),
      btn("Leave the field", () => {
        closeMenu();
        ctx.go("title");
      }, false, 13),
    ),
    controlsList,
  );
  const endCard = h(
    "div",
    { class: "card end", role: "dialog", "aria-label": "The lamp is lit", hidden: true },
    h("p", { class: "card-title" }, "The lamp is lit."),
    h("nav", { class: "card-actions" }, btn("Again", () => restart(), true, 17), btn("Title", () => ctx.go("title"), false, 23)),
  );
  const el = h("section", { class: "screen play", "data-for": "play", "aria-label": "The Last Field" }, probe, pad.el, toast, pauseCard, endCard);

  // The curtain's line (index.html: .curtain .line), driven by the simulation's frames.
  const curtainEl = document.querySelector(".curtain");
  const curtainLine = curtainEl?.querySelector(".line") || null;

  // ---- what build() makes ----
  let built = false, stage = null, troupe = null, marks = null, sim = null;
  let heroActor = null;
  /** foeActors[i] shows sim.foes[i] (the level's foes, then the spare slots). */
  const foeActors = [];
  const foeKeys = [...LEVEL1.foes.map((f) => f.key), ...SPARE_KEYS];
  const weaponKey = query.get("weapon") || "staff";
  const seed0 = Number.parseInt(query.get("seed") ?? "", 10) || 1;

  /**
   * Build the stage, the figures and the simulation (once; the loading lantern shows meanwhile).
   * @param {(p: number, text?: string) => void} [progress]
   */
  async function build(progress = () => {}) {
    if (built) return;
    progress(0.1, "Walking out to the fields…");
    stage = createStage({ quality: view.tier, layout: "fallow" });
    progress(0.35, "The Unburied stir…");
    let done = 0;
    const count = 1 + foeKeys.length;
    const tick = (f) => (progress(0.35 + 0.45 * (++done / count)), f);
    const [heroFig, ...foeFigs] = await Promise.all([makeFigure("stook", { castShadow: false }).then(tick), ...foeKeys.map((k) => makeEnemy(k).then(tick))]);
    const entries = [castEntry("stook"), ...foeKeys.map((k) => ({ ...enemyEntry(k), keyLight: ENEMY_KEY }))];
    troupe = createTroupe(stage.scene, [heroFig, ...foeFigs], entries, { tier: view.tier, twos: query.get("twos") === "1", light: stage.shadowLight });
    heroActor = troupe.actors[0];
    for (let i = 1; i < troupe.actors.length; i++) foeActors.push(troupe.actors[i]);
    for (const a of troupe.actors) a.control = "driven";
    // Posted, his root stands `posted`'s fit.fwd in front of the post's axis (staff.js postFit, U5).
    const fit = heroActor.anim.info("posted")?.fit;
    if (fit && Number.isFinite(fit.fwd)) postFwd = fit.fwd;
    else console.error("The Unlit Fallows: stook's posted clip has no fit; the nape's depth stands in");
    marks = createMarks({ max: 24 });
    stage.scene.add(marks.mesh);
    sim = createSim({ weapon: weaponKey, seed: seed0 });
    foeFrozen = new Int32Array(sim.foes.length);
    for (let i = 0; i < sim.foes.length; i++) {
      foeView.push({ clip: "", at: 0, warm: 0, shown: false, yaw: 0, dx: 0 });
    }
    progress(0.85, "Raising the moon…");
    reset();
    for (let i = 0; i < 90; i++) stage.update(1 / 30, camera);
    try {
      await view.renderer.compileAsync(stage.scene, camera);
    } catch {
      /* compiling early is only an optimisation */
    }
    built = true;
    progress(0.97);
  }

  // ---- the view's state (all made once) ----
  let acc = 0, manual = false, stepsLast = 0, heroFrozen = 0, foeFrozen = null;
  const foeView = [];
  const hv = { serial: -1, clip: "", prevClip: "", clipAge: 0, carry: undefined, handover: -1, x: 0, simX: 0, dx: 0, z: 0, yaw: HALF_PI, lead: NUMBERS.camera.lead, shake: 0, shakeLeft: 0 };
  /** Posted, his root this far in front of the post's axis (m): `posted`'s fit.fwd, read at build. */
  let postFwd = -STAFF.nape[2];
  const P = { clip: "idle", once: false, fade: 0.2, armFade: undefined, at: 0, carry: null, cup: false, speed: 0, serial: 0, staff: 0, shake: 0 };
  const F = { clip: "idle", once: false, at: 0, speed: 0, attack: null };
  const D = { x: 0, y: 0, z: 0, yaw: 0, speed: 0, gait: null, fade: 0.25 };
  const PO = { fade: 0.12, armFade: undefined, at: 0, once: true, restart: true, speed: 1 };
  const SHAKE = { fade: 0.03, at: 0, once: true, restart: true, speed: 1 };
  const post = [0, 0, 0];
  const pos = new THREE.Vector3(), look = new THREE.Vector3(), v = new THREE.Vector3();
  let camX = 0, camAim = 0, nudgeDir = 0, nudgeLeft = 0, snapNext = false, vignette = 0;
  let curtainState = "", toastUntil = -1, endAt = -1, endShown = false, beacons = null, gateOpen = 0, gateLift = 0;
  let cHeldAt = -1, eHeld = false, time = 0;
  const edges = { l: 14, r: 14 };
  /** "figure:clip" for each clip the simulation asked for that a figure lacks (the browser test fails on any). */
  const missing = [];

  /** Whether the actor has the clip `name`; one it lacks is a console error (once per figure and clip) and the actor keeps what it plays. */
  function has(actor, name) {
    if (actor.anim.info(name)) return true;
    const id = `${actor.key}:${name}`;
    if (!missing.includes(id)) {
      missing.push(id);
      console.error(`The Unlit Fallows: ${actor.key} has no "${name}" clip`);
    }
    return false;
  }

  // ---- input ----
  function readControls() {
    const inp = sim.input;
    const kl = keys.held("ArrowLeft", "KeyA"), kr = keys.held("ArrowRight", "KeyD");
    inp.move = kl !== kr ? (kr ? 1 : -1) : pad.dir;
    if (keys.take("KeyR")) pad.run = !pad.run;
    inp.run = pad.run || pad.runHeld || keys.held("ShiftLeft", "ShiftRight");
    // Cup: held while held; a quick tap (keyboard CUP_TAP, touch TAP_MS) toggles it on or off.
    const c = keys.held("KeyC"), cTook = keys.take("KeyC");
    if (c && cHeldAt < 0) cHeldAt = time;
    if (!c) {
      // Let go after a short hold, or pressed and let go between two frames.
      if ((cHeldAt >= 0 && time - cHeldAt < CUP_TAP) || (cTook && cHeldAt < 0)) inp.cupToggle = true;
      cHeldAt = -1;
    }
    if (pad.cupTap()) inp.cupToggle = true;
    inp.cup = c || pad.held("cup");
    if (keys.take("Space", "KeyW", "ArrowUp") || pad.take("jump")) inp.jump = true;
    if (keys.take("KeyJ", "KeyX") || pad.take("attack")) inp.attack = true;
    if (keys.take("KeyK", "KeyZ") || pad.take("dodge")) inp.dodge = true;
    if (keys.take("KeyL")) inp.parry = true;
    if (keys.take("KeyF") || pad.take("staff")) inp.staff = true;
    // Hands: the press, held, and the release (a tap is a press and a release).
    const e = keys.held("KeyE"), eTook = keys.take("KeyE");
    if (eTook || pad.take("hands")) inp.handsDown = true;
    if ((eHeld && !e) || (eTook && !e) || pad.takeUp("hands")) inp.handsUp = true;
    eHeld = e;
    inp.handsHeld = e || pad.held("hands");
    pad.take("cup");
    pad.takeUp("cup");
    if (keys.take("Escape", "KeyP")) openMenu();
  }

  // ---- the simulation ----
  function onEvent(e) {
    const hero = sim.hero;
    switch (e.type) {
      case "hit": {
        haptic(12);
        const f = sim.foes[e.a];
        if (f) nudge(f.x >= hero.x ? 1 : -1);
        break;
      }
      case "hurt": {
        haptic(35);
        const f = sim.foes[e.a];
        if (f) nudge(f.x >= hero.x ? -1 : 1);
        break;
      }
      case "parry":
        buzzTwice(20);
        break;
      case "alert":
        if (e.b === ALERT.HUNTING) buzzTwice(15);
        break;
      case "lampLit":
        if (!sim.lamps[e.a]?.end) toastUntil = sim.frame + TOAST_FRAMES;
        break;
      case "relight":
        snapNext = true;
        break;
      case "end":
        endAt = sim.frame;
        break;
      default:
        break;
    }
  }
  const later = { 15: () => haptic(15), 20: () => haptic(20) };
  function buzzTwice(ms) {
    haptic(ms);
    setTimeout(later[ms], ms + 70);
  }
  function nudge(dir) {
    nudgeDir = dir;
    nudgeLeft = NUDGE_FRAMES;
  }

  /** One fixed step, counting which bodies it held frozen (their clips stand still for it). */
  function stepSim() {
    if (sim.hero.frozen > 0) heroFrozen++;
    const foes = sim.foes;
    for (let i = 0; i < foes.length; i++) if (foes[i].frozen > 0 && foes[i].active) foeFrozen[i]++;
    sim.step();
    sim.events.drain(onEvent);
  }

  // ---- showing it ----
  const approach = (a, b, step) => (a < b ? Math.min(b, a + step) : Math.max(b, a - step));

  /** `a` turned toward `b` (radians) by at most `step`, the short way round, kept within ±π. */
  function turn(a, b, step) {
    let d = b - a;
    d -= Math.round(d / TAU) * TAU;
    let r = a + (d > step ? step : d < -step ? -step : d);
    if (r > Math.PI) r -= TAU;
    else if (r <= -Math.PI) r += TAU;
    return r;
  }

  /** The way he faces (yaw, 0 = the camera): his facing, the camera on the post, the lamp he lights, the gate he lifts, the zombie that holds him. */
  function heroYaw(hero) {
    const s = hero.state;
    if (FRONT[s]) return 0;
    if (s === HSTATE.GRABBED && hero.grabFoe >= 0 && sim.foes[hero.grabFoe]) return (sim.foes[hero.grabFoe].x >= hero.x ? 1 : -1) * HALF_PI;
    if (s === HSTATE.LIGHT && sim.lamps[hero.lamp]) {
      const l = sim.lamps[hero.lamp];
      return Math.atan2(l.x - hv.x, l.z - hv.z);
    }
    if (s === HSTATE.LIFT && sim.barriers[hero.lamp]) return (sim.barriers[hero.lamp].x >= hero.x ? 1 : -1) * HALF_PI;
    return hero.facing * HALF_PI;
  }

  /** Drive Stook from the simulation: where he is, his facing, his lane, his clip, his carry, his flame and his staff. */
  function driveHero(dt, n) {
    const hero = sim.hero, a = heroActor, s = hero.state;
    heroPresentation(hero, P);
    // U5's carries, so the staff is where the sim says (design §2.6). A carry layer acts only over
    // its own clips (profiles.js `over`), so while the staff is in his hand `staff` stays on (the
    // guard and the moves hold it themselves; a drawn dodge, walk, jump, hit or landing take it
    // from the layer) and `held` takes over for a knockdown, roll or grab (the shake's jolt
    // included). Either is set at once: a layer easing in under a quick fade lets the clip's own
    // draw (0) through and the staff flies to the sling. The animator keeps one carry at a time,
    // so between the two: out of a knockdown or grab into the guard, `held` stays on while that
    // clip fades out (HANDOVER); where a clip the outgoing layer acts on is still showing, the
    // new clip is cut in (a knockdown from a walk, a walk straight out of a knockdown).
    let carry = P.carry, cutIn = false;
    if (hero.staff === STAFF_AT.HAND) carry = s === HSTATE.KNOCKED || s === HSTATE.ROLL || s === HSTATE.GRABBED ? "held" : "staff";
    if (carry !== hv.carry) {
      const swap = hero.staff === STAFF_AT.HAND && (hv.carry === "staff" || hv.carry === "held") && (carry === "staff" || carry === "held");
      if (swap && hv.carry === "held" && !overs(carry, P.clip)) {
        if (hv.handover < 0) hv.handover = HANDOVER;
        hv.handover -= dt;
        if (hv.handover > 0) carry = "held";
      }
      if (carry !== hv.carry) {
        cutIn = swap && (overs(hv.carry, hv.clip) || (hv.clipAge < FADE_MAX && overs(hv.carry, hv.prevClip)));
        hv.carry = carry;
        hv.handover = -1;
        a.anim.carry(carry, 1, hero.staff === STAFF_AT.HAND && carry ? Infinity : undefined);
      }
    } else hv.handover = -1;
    P.carry = carry;
    const fresh = P.serial !== hv.serial;
    // His x: the sim's, plus the view's step. Onto a level post's foot the sim puts him at once (he
    // is carried there), and pulling his staff he steps to it; then back to the sim's x.
    if (snapNext) hv.dx = 0;
    else if (fresh && s === HSTATE.CLIMB) hv.dx -= hero.x - hv.simX;
    hv.simX = hero.x;
    const pulling = s === HSTATE.PULL;
    hv.dx = approach(hv.dx, pulling ? hero.staffX - hero.x : 0, (pulling || s === HSTATE.CLIMB ? STEP_IN : STEP_OUT) * dt);
    hv.x = hero.x + hv.dx;
    const onPost = hero.post !== NO_POST && s !== HSTATE.LEAP;
    const zTo = onPost ? hero.postZ + postFwd : pulling ? hero.staffZ + postFwd : LEVEL1.lane.z;
    const yawTo = heroYaw(hero);
    hv.z = approach(hv.z, zTo, (FRONT[s] ? POST_RATE : LANE_RATE) * dt);
    hv.yaw = turn(hv.yaw, yawTo, TURN_RATE * dt);
    if (snapNext) {
      hv.z = zTo;
      hv.yaw = yawTo;
    }
    D.x = hv.x;
    D.y = hero.y;
    D.z = hv.z;
    D.yaw = hv.yaw;
    D.speed = P.speed;
    const ok = has(a, P.clip);
    D.gait = ok && !P.once && GAITS.has(P.clip) ? P.clip : null;
    D.fade = cutIn ? 0 : P.fade;
    a.drive(D);
    let started = false;
    if (P.clip !== "grabbed") hv.shakeLeft = 0;
    // Grabbed: each press of the shake restarts the jolt; the struggle comes back after it.
    if (P.shake !== hv.shake) {
      hv.shake = P.shake;
      if (P.clip === "grabbed" && has(a, "shake")) {
        a.playClip("shake", SHAKE);
        hv.shakeLeft = SHAKE_S;
        started = true;
      }
    }
    if (hv.shakeLeft > 0 && P.clip === "grabbed") hv.shakeLeft -= dt;
    else if (ok && !D.gait && (fresh || P.clip !== hv.clip || a.anim.current !== P.clip)) {
      // Pulling his staff starts with his hand on the shaft: from the idle it needs 0.2 s (U5).
      PO.fade = cutIn ? 0 : P.clip === "pull" && P.fade < 0.2 ? 0.2 : P.fade;
      PO.armFade = cutIn ? 0 : P.armFade;
      PO.at = P.at;
      PO.once = P.once;
      a.playClip(P.clip, PO);
      started = true;
    }
    hv.serial = P.serial;
    if (P.clip !== hv.clip) {
      hv.prevClip = hv.clip;
      hv.clipAge = 0;
    } else hv.clipAge += dt;
    hv.clip = P.clip;
    // The clip keeps the sim's time: it stands the frame it starts (at `at`), then moves by the
    // steps that ran less those the hit stop held him for.
    a.clipRate = started || !(dt > 0) ? 0 : ((n - heroFrozen) * STEP) / dt;
    const acting = a.anim.acting;
    if (acting) {
      acting.health = hero.health;
      // Where his staff stands or lies (contract §2.3): root space, into a preallocated array.
      // The leap lets go of it at its unhook (the clip carries it out of the ground, U5).
      if ("post" in acting) {
        const placed = hero.staff === STAFF_AT.PLANTED || hero.staff === STAFF_AT.DROPPED;
        if (placed && !(s === HSTATE.LEAP && hero.post === OWN_POST && hero.t >= LEAP_UNHOOK)) {
          const dx = hero.staffX - hv.x, dy = -hero.y, dz = hero.staffZ - hv.z, c = Math.cos(hv.yaw), sn = Math.sin(hv.yaw);
          post[0] = (dx * c - dz * sn) / a.scale;
          post[1] = dy / a.scale;
          post[2] = (dx * sn + dz * c) / a.scale;
          acting.post = post;
        } else acting.post = null;
      }
      if ("postLie" in acting) acting.postLie = hero.staff === STAFF_AT.DROPPED ? 1 : 0;
    }
  }

  /** Drive each zombie: shown and posed only near the camera. */
  function driveFoes(dt, n) {
    const foes = sim.foes, hero = sim.hero;
    for (let i = 0; i < foeActors.length; i++) {
      const f = foes[i], a = foeActors[i], fv = foeView[i];
      if (!f || !f.active) {
        a.skip = true;
        a.root.visible = false;
        fv.shown = false;
        fv.warm = 0;
        continue;
      }
      const near = Math.abs(f.x - camX) <= OFFSCREEN;
      if (!near) {
        a.skip = true;
        a.root.visible = false;
        fv.shown = false;
        fv.warm = 0;
        continue;
      }
      a.skip = false;
      if (!fv.shown) {
        // Coming back into view: posed WARM frames before it shows, its clip started afresh.
        if (fv.warm === 0) {
          fv.clip = "";
          fv.yaw = f.facing * HALF_PI;
          fv.dx = 0;
        }
        fv.warm++;
        if (fv.warm > WARM) fv.shown = true;
      }
      a.root.visible = fv.shown;
      foePresentation(f, F);
      fv.yaw = f.act === ACT.FALL || f.act === ACT.DOWN || f.act === ACT.COLLAPSE || f.act === ACT.DEAD ? fv.yaw : approach(fv.yaw, f.facing * HALF_PI, TURN_RATE * dt);
      // Holding him, its root stands GRAB_GAP from his (grabHold's hands on his shoulders).
      const holding = f.act === ACT.GRAB_HOLD && hero.grabFoe === i && hero.state === HSTATE.GRABBED;
      fv.dx = approach(fv.dx, holding ? hv.x + (f.x >= hero.x ? GRAB_GAP : -GRAB_GAP) - f.x : 0, GRAB_RATE * dt);
      D.x = f.x + fv.dx;
      D.y = 0;
      D.z = f.z;
      D.yaw = fv.yaw;
      D.speed = F.speed;
      const ok = has(a, F.clip);
      D.gait = ok && !F.once && GAITS.has(F.clip) ? F.clip : null;
      D.fade = 0.25;
      a.drive(D);
      let started = false;
      if (ok && !D.gait && (F.clip !== fv.clip || (F.once && F.at < fv.at - 1e-4) || a.anim.current !== F.clip)) {
        PO.fade = fv.clip ? 0.12 : 0;
        PO.armFade = undefined;
        PO.at = F.at;
        PO.once = F.once;
        a.playClip(F.clip, PO);
        started = true;
      }
      fv.clip = F.clip;
      fv.at = F.at;
      a.clipRate = started || !(dt > 0) ? 0 : ((n - foeFrozen[i]) * STEP) / dt;
      const acting = a.anim.acting;
      if (acting && "alert" in acting) acting.alert = f.alert === ALERT.HUNTING ? 1 : f.alert === ALERT.LOST ? 1 / 3 : f.alert / 3;
    }
  }

  /** The camera (design.md §10): the side view, leading him, drawn toward a hunter near him, kept off the lane's ends. */
  function aim(dt, snap) {
    const hero = sim.hero, C = NUMBERS.camera, V = STAGE_VIEWS.side;
    const dead = hero.state === HSTATE.HEAP || hero.state === HSTATE.RELIGHT;
    const leadTo = hero.posted || dead ? 0 : hero.facing * C.lead;
    hv.lead = snap ? leadTo : hv.lead + (leadTo - hv.lead) * (1 - Math.exp(-dt * 2.2));
    let cx = hero.x + hv.lead;
    if (!dead) {
      let best = -1, bd = C.within;
      for (let i = 0; i < sim.foes.length; i++) {
        const f = sim.foes[i];
        if (!f.active || f.dead || f.collapsing || f.alert !== ALERT.HUNTING) continue;
        const d = Math.abs(f.x - hero.x);
        if (d <= bd) {
          bd = d;
          best = i;
        }
      }
      if (best >= 0) cx += C.toward * (sim.foes[best].x - cx);
    }
    // Stook stays in the middle `keep` of the width (at the lane's depth), and the frame stops endMargin short of the lane's ends.
    const halfW = (V.position[2] - LEVEL1.lane.z) * Math.tan((C.fov * Math.PI) / 360) * camera.aspect;
    const keep = C.keep * halfW;
    if (cx < hero.x - keep) cx = hero.x - keep;
    if (cx > hero.x + keep) cx = hero.x + keep;
    const lo = LEVEL1.lane.minX + C.endMargin, hi = LEVEL1.lane.maxX - C.endMargin;
    cx = cx < lo ? lo : cx > hi ? hi : cx;
    camAim = cx;
    pos.set(V.position[0] + cx, V.position[1], V.position[2]);
    look.set(V.target[0] + cx, V.target[1], V.target[2]);
    director.aim(pos, look, C.fov, AIM);
    if (snap) director.snap();
  }

  /** The controls' mode, the Hands icon and the rings, from the simulation. */
  function showControls() {
    const hero = sim.hero, s = hero.state;
    const mode = endShown || s === HSTATE.DONE ? "done" : s === HSTATE.HEAP || s === HSTATE.RELIGHT ? "dead" : s === HSTATE.GRABBED ? "grabbed" : hero.posted || s === HSTATE.STRIKE ? "posted" : "explore";
    pad.setMode(mode);
    if (mode === "posted") pad.setRing(hero.charge, time);
    else if (mode === "grabbed") pad.setRing(hero.mash / 5, time);
    else if (mode === "explore") pad.setHands(handsKind(hero));
  }

  /** What Hands would do where he stands (the same order as the simulation's hands()). */
  function handsKind(hero) {
    const H = NUMBERS.hero, x = hero.x;
    const withStaff = hero.staff === STAFF_AT.SLUNG || hero.staff === STAFF_AT.HAND;
    const lamps = sim.lamps, bars = sim.barriers, posts = LEVEL1.posts; // indexed loops: no iterators per frame
    if (withStaff) for (let i = 0; i < lamps.length; i++) if (!lamps[i].lit && Math.abs(lamps[i].x - x) <= H.lampReach) return "lamp";
    for (let i = 0; i < bars.length; i++) if (bars[i].kind === "gate" && !bars[i].open && Math.abs(bars[i].x - x) <= H.gateReach) return "latch";
    const own = hero.staff === STAFF_AT.PLANTED && Math.abs(hero.staffX - x) <= H.postReach;
    if (!own) for (let i = 0; i < posts.length; i++) if (Math.abs(posts[i].x - x) <= H.postReach) return "rung";
    return own ? "pull" : "plant";
  }

  /** The curtain's death and relight lines, the lamp-lit line and the end card. */
  function showCards() {
    const hero = sim.hero;
    let want = "";
    if (hero.state === HSTATE.HEAP && hero.t >= CURTAIN_FROM) want = hero.t >= RELIGHT_LINE_AT ? "relight" : "death";
    if (want !== curtainState) {
      curtainState = want;
      if (curtainEl) {
        curtainEl.classList.toggle("play", !!want);
        curtainEl.classList.toggle("down", !!want);
      }
      if (curtainLine) curtainLine.textContent = want === "death" ? "The light goes out." : want === "relight" ? "The lamp takes him back." : "";
      if (want) body.dataset.curtain = want;
      else delete body.dataset.curtain;
    }
    const lit = sim.frame < toastUntil;
    if (toast.hidden === lit) toast.hidden = !lit;
    if (!endShown && endAt >= 0 && sim.frame >= endAt + END_AFTER && sim.done) showEnd();
  }

  /** The end card (once the end lamp is lit: sim.done, which nothing undoes but Again). */
  function showEnd() {
    if (endShown) return;
    endShown = true;
    endCard.hidden = false;
    body.dataset.end = "1";
    pad.setMode("done"); // at once, not on the next frame (Back can bring it up between frames)
  }

  /** The lamps' flames (a flare when lit) and the gate. */
  function showWorld(dt) {
    for (let i = 0; i < sim.lamps.length; i++) {
      const l = sim.lamps[i];
      const k = l.lit ? 1 + 0.5 * Math.max(0, 1 - (sim.frame - l.litAt) / 50) : 0;
      if (k !== beacons[i]) {
        beacons[i] = k;
        stage.setBeacon(i, k);
      }
    }
    if (stage.gate) {
      let b = null;
      for (let i = 0; i < sim.barriers.length; i++) if (sim.barriers[i].kind === "gate") b = sim.barriers[i];
      const hero = sim.hero;
      const lift = b?.open ? 1 : hero.state === HSTATE.LIFT ? Math.min(1, hero.t / HERO_FRAMES.lift.total) : 0;
      const open = b?.open ? Math.min(1, gateOpen + dt / 1.2) : 0;
      if (open !== gateOpen || Math.abs(lift - gateLift) > 1e-4) {
        gateOpen = open;
        gateLift = gateLift + (lift - gateLift) * Math.min(1, dt * 10);
        stage.setGate(gateOpen, gateLift);
      }
    }
  }

  /**
   * One frame of the game: read the controls (live), run `steps` fixed steps, then show the result
   * over dt seconds.
   */
  function frame(dt, steps, live) {
    if (live) readControls();
    heroFrozen = 0;
    foeFrozen.fill(0);
    for (let i = 0; i < steps; i++) stepSim();
    stepsLast = steps;
    driveHero(dt, steps);
    driveFoes(dt, steps);
    troupe.update(dt);
    aim(dt, snapNext);
    snapNext = false;
    showControls();
    showCards();
    showWorld(dt);
    // The flame gutters at a quarter: the vignette closes in.
    const k = sim.hero.health <= 0.25 && sim.hero.present ? 1 : 0;
    vignette += (k - vignette) * Math.min(1, dt * 3);
    ctx.film?.setVignette(vignette);
  }

  /** Back to the level's start (entering, "Again"): the simulation and everything shown from it. */
  function reset() {
    sim.restart();
    sim.setWeapon(weaponKey);
    acc = 0;
    hv.serial = -1;
    hv.clip = "";
    hv.carry = undefined;
    hv.handover = -1;
    hv.prevClip = "";
    hv.clipAge = 0;
    hv.x = hv.simX = sim.hero.x;
    hv.dx = 0;
    hv.z = LEVEL1.lane.z;
    hv.yaw = sim.hero.facing * HALF_PI;
    hv.lead = sim.hero.facing * NUMBERS.camera.lead;
    hv.shake = sim.hero.mashSerial;
    hv.shakeLeft = 0;
    camX = sim.hero.x + hv.lead;
    for (const fv of foeView) {
      fv.clip = "";
      fv.warm = 0;
      fv.shown = false;
      fv.dx = 0;
    }
    beacons = new Array(sim.lamps.length).fill(-1);
    gateOpen = gateLift = 0;
    stage.setGate(0, 0);
    toastUntil = -1;
    endAt = -1;
    endShown = false;
    endCard.hidden = true;
    delete body.dataset.end;
    curtainState = "x";
    showIrons();
    heroActor.anim.carry(null, 0, Infinity);
    heroActor.place(sim.hero.x, hv.z, hv.yaw);
    heroActor.control = "driven";
    frame(0, 0, false);
    aim(0, true);
  }

  /** The irons' iron shoe on the staff's foot shows only with the late weapon (dress.showProp, U5; until then the prop's own visibility). */
  function showIrons() {
    const on = sim.weapon.key === "irons", dress = heroActor.figure.dress;
    if (dress?.showProp) dress.showProp("irons", on);
    else if (heroActor.figure.props?.irons) heroActor.figure.props.irons.visible = on;
  }

  function restart() {
    reset();
    showCards();
  }

  // ---- pause ----
  // The loop stands still while the card is up, so its keys are read here: Esc or P resumes.
  addEventListener("keydown", (e) => {
    if (!menuOpen || e.repeat || (e.code !== "Escape" && e.code !== "KeyP")) return;
    e.preventDefault();
    closeMenu();
  });
  function openMenu() {
    if (menuOpen || !active) return;
    // Once the end lamp is lit there is no going back to a lamp: Back, Esc and the pause button
    // bring the end card up at once instead of the pause card.
    if (sim?.done) return showEnd();
    menuOpen = true;
    pauseCard.hidden = false;
    controlsList.hidden = true;
    body.dataset.paused = "1";
    pad.release();
    keys.clear();
    ctx.pause?.("menu");
    requestAnimationFrame(() => {
      if (menuOpen && !matchMedia("(pointer: coarse)").matches) resumeBtn.focus({ preventScroll: true });
    });
  }
  function closeMenu() {
    if (!menuOpen) return;
    menuOpen = false;
    pauseCard.hidden = true;
    delete body.dataset.paused;
    resumeBtn.blur();
    keys.clear();
    ctx.resume?.("menu");
  }

  // ---- the screen ----
  const api = {
    name: "play",
    el,
    get scene() {
      return stage?.scene ?? null;
    },
    get shadowMoves() {
      return stage ? stage.shadowMoves : 0;
    },
    get built() {
      return built;
    },
    build,
    ready: () => built,
    layout() {
      const r = probe.getBoundingClientRect();
      edges.l = r.left;
      edges.r = window.innerWidth - r.right;
    },
    enter() {
      active = true;
      giveBack();
      time = 0;
      cHeldAt = -1;
      eHeld = false;
      pad.release();
      pad.run = false;
      closeMenu();
      reset();
    },
    exit() {
      active = false;
      giveBack();
      closeMenu();
      pad.release();
      endCard.hidden = true;
      delete body.dataset.end;
      delete body.dataset.curtain;
      curtainEl?.classList.remove("play");
      if (curtainState) curtainEl?.classList.remove("down");
      curtainState = "";
      toast.hidden = true;
      ctx.film?.setVignette(0);
      vignette = 0;
    },
    update(dt) {
      if (!built || menuOpen) return;
      time += dt;
      if (manual) return; // the browser test steps it (test.step)
      acc += dt;
      let n = Math.floor(acc / STEP + 1e-9);
      if (n > MAX_STEPS) {
        n = MAX_STEPS;
        acc = 0;
      } else acc -= n * STEP;
      frame(dt, n, true);
    },
    /** After the director has moved the camera: the nudge, the markers, the stage's lights and wind. */
    post(dt) {
      if (!built) return;
      if (nudgeLeft > 0) {
        camera.position.x += NUDGE * nudgeDir;
        nudgeLeft--;
      }
      camera.updateMatrixWorld();
      camX = camera.position.x;
      showMarks();
      stage.update(dt, camera);
    },
    onBack() {
      if (endShown) {
        ctx.go("title");
        return true;
      }
      if (sim?.done) {
        showEnd();
        return true;
      }
      if (menuOpen) closeMenu();
      else openMenu();
      return true;
    },
    /** The app went to the background: the pause card, and let go of every control. */
    pauseForApp() {
      pad.release();
      keys.clear();
      if (active) openMenu();
    },
    release() {
      pad.release();
      keys.clear();
    },
    get state() {
      if (!built) return { built: false };
      let visible = 0;
      for (const a of foeActors) if (a.root.visible) visible++;
      return {
        built: true,
        frame: sim.frame,
        steps: stepsLast,
        foesVisible: visible,
        marks: marks.count,
        paused: menuOpen,
        missing: missing.slice(),
        figures: troupe.actors.map((a) => ({ key: a.key, fallback: a.figure.fallback })),
        mode: pad.mode,
        curtain: curtainState,
        manual,
      };
    },
    test: null,
  };

  // ---- the markers ----
  function showMarks() {
    marks.begin();
    const hero = sim.hero, W = window.innerWidth, H = window.innerHeight;
    for (let i = 0; i < foeActors.length; i++) {
      const f = sim.foes[i];
      if (!f || !f.active || f.dead || f.collapsing) continue;
      const blind = f.blindT > 0;
      if (f.alert === ALERT.UNAWARE && !blind) continue;
      const glyph = blind ? MARK.SPIRAL : f.alert === ALERT.SUSPICIOUS || f.alert === ALERT.LOST ? MARK.HALF : f.alert === ALERT.SEARCHING ? MARK.QUESTION : MARK.FULL;
      const lost = f.alert === ALERT.LOST && !blind;
      const a = foeActors[i], headBone = a.figure.bones.Head;
      if (a.root.visible && headBone) {
        headBone.updateWorldMatrix(true, false);
        v.setFromMatrixPosition(headBone.matrixWorld);
        v.y += OVER_HEAD;
      } else v.set(f.x, a.height + OVER_HEAD, f.z);
      const wx = v.x, wy = v.y, wz = v.z;
      v.project(camera);
      // A glyph that would be cut by the screen's edge becomes the chevron.
      if (a.root.visible && v.x >= -0.96 && v.x <= 0.96) {
        marks.world(wx, wy, wz, glyph, lost ? 0.75 : 1, lost ? 0.45 : 1);
      } else if (Math.abs(f.x - hero.x) <= CHEVRON_WITHIN) {
        const side = v.x < 0 ? -1 : 1;
        const inset = side < 0 ? edges.l + CHEVRON_IN_LEFT : edges.r + CHEVRON_IN_RIGHT;
        const ny = v.y < CHEVRON_LOW ? CHEVRON_LOW : v.y > CHEVRON_HIGH ? CHEVRON_HIGH : v.y;
        marks.edge(side * (1 - (2 * inset) / W), ny, side, 1);
      }
    }
    marks.end(W, H);
  }

  // ---- the browser test's hooks (window.game.test.play) ----
  const DEFAULTS = { move: 0, run: false, cup: false, cupToggle: false, jump: false, attack: false, dodge: false, parry: false, handsDown: false, handsHeld: false, handsUp: false, staff: false, toward: false };
  const EDGES = new Set(["jump", "attack", "dodge", "parry", "handsDown", "handsUp", "staff", "cupToggle"]);
  const heldInput = {};
  /** The test takes the clock: the loop stops (the hooks draw when asked) and the sim runs only when stepped. */
  function takeOver() {
    if (manual) return;
    manual = true;
    ctx.pause?.("test");
  }
  function giveBack() {
    if (!manual) return;
    manual = false;
    acc = 0;
    ctx.resume?.("test");
  }
  /** One step, then everything a frame does (the director and the post pass included). */
  function testStep() {
    for (const k in heldInput) sim.input[k] = heldInput[k];
    frame(STEP, 1, false);
    director.update(STEP, view.width, view.height);
    api.post(STEP);
  }
  api.test = {
    /** sim.snapshot() plus every event type's count and what the view shows. */
    state() {
      const s = sim.snapshot();
      s.counts = { ...sim.counts };
      s.view = {
        heroClip: heroActor.anim.current,
        heroClipTime: heroActor.anim.time,
        hitStop: sim.hitStop,
        heroAt: P.once ? P.at : null,
        // How far the shown one-shot's time is from the sim's (s; 0 when another clip shows).
        clipLag: P.once && heroActor.anim.current === P.clip ? Math.min(P.at, heroActor.anim.info(P.clip)?.duration ?? P.at) - heroActor.anim.time : 0,
        heroCarry: hv.carry ?? null,
        heroX: hv.x,
        heroZ: hv.z,
        heroYaw: hv.yaw,
        staff: heroActor.anim.acting?.staff?.state ?? -1,
        thunks: heroActor.anim.acting?.events?.thunks ?? 0,
        foes: foeActors.map((a, i) => ({ index: i, key: a.key, visible: a.root.visible, clip: a.anim.current, x: a.x, time: a.anim.time })),
        marks: marks.count,
        mode: pad.mode,
        hands: pad.el.dataset.hands,
        curtain: curtainState,
        toast: !toast.hidden,
        end: endShown,
        irons: !!heroActor.figure.props?.irons?.visible,
        missing: missing.slice(),
      };
      return s;
    },
    /** Stop the real-time accumulator and run exactly n steps (each a full frame of the view), then draw once (unless draw is false). */
    step(n = 1, draw = true) {
      takeOver();
      for (let i = 0; i < n; i++) testStep();
      if (draw) ctx.redraw?.();
      return sim.frame;
    },
    /** Hold `input` (sim.input fields) for n steps, then let go (holding Hands presses it first and lets it up after). */
    hold(input, n = 1, draw = true) {
      takeOver();
      for (const k in input) {
        if (EDGES.has(k)) sim.input[k] = input[k];
        else heldInput[k] = input[k];
      }
      if (input.handsHeld) sim.input.handsDown = true;
      for (let i = 0; i < n; i++) testStep();
      for (const k in input) {
        if (EDGES.has(k)) continue;
        delete heldInput[k];
        sim.input[k] = DEFAULTS[k];
      }
      if (input.handsHeld) sim.input.handsUp = true;
      if (draw) ctx.redraw?.();
      return sim.frame;
    },
    /** One press (an edge) and the step that takes it: jump | attack | dodge | parry | hands (a tap) | staff | cup (a toggle). */
    press(name, draw = true) {
      takeOver();
      if (name === "hands") sim.input.handsDown = sim.input.handsUp = true;
      else if (name === "cup") sim.input.cupToggle = true;
      else if (EDGES.has(name)) sim.input[name] = true;
      testStep();
      if (draw) ctx.redraw?.();
      return sim.frame;
    },
    /** Draw one frame now. */
    draw: () => ctx.redraw?.(),
    teleport(x) {
      sim.teleport(x);
      hv.z = LEVEL1.lane.z;
      hv.yaw = sim.hero.facing * HALF_PI;
      snapNext = true;
      testStepIfManual();
    },
    spawn(key, x, opts = {}) {
      const i = sim.spawn(key, x, opts);
      if (i >= 0 && foeActors[i] && foeActors[i].key !== key) console.warn(`The Unlit Fallows: a ${key} spawned in the ${foeActors[i].key}'s slot ${i} shows as a ${foeActors[i].key}`);
      return i;
    },
    /** Back to the level's start, as "Again" does (the simulation replays its first seed). */
    restart() {
      restart();
      testStepIfManual();
    },
    clearFoes: () => sim.clearFoes(),
    setHealth: (v) => sim.setHealth(v),
    weapon(key) {
      sim.setWeapon(key);
      showIrons();
      return sim.weapon.key;
    },
    /** Replay the luck from seed n (sim.rng), where things stand. */
    seed(n) {
      sim.rng.reset(n);
    },
    camera: () => ({ x: camAim, lead: hv.lead, position: camera.position.x }),
    /** Back to real time (the loop runs the simulation again). */
    live: giveBack,
    get manual() {
      return manual;
    },
    sim: () => sim,
  };
  function testStepIfManual() {
    if (manual) {
      testStep();
      ctx.redraw?.();
    }
  }

  return api;
}
