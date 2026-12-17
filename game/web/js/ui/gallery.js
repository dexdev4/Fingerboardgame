// The cast gallery: one character at a time, centre stage, while the other two step back into
// the shadows. Drag on the stage to turn the character (a turntable with inertia), pinch, wheel
// or slide to zoom from the whole figure to the face, and change character with the arrows, the
// dots, a swipe across the card, or the arrow keys: the camera travels to them. The card (right
// in landscape, a bottom sheet in portrait) has who they are and buttons that play their moves
// through the animator (walk, run and sneak in place). "Game size" pulls the camera back to the
// stroll's framing and turns them side-on, to see how they read in play.
//
// The back row is placed by the chosen one's height: behind a small character it steps further
// back and wider apart, so nobody in the shadows looks bigger on screen than the star. Jumps
// and cheers widen the framing for as long as they last (and the zoom gives way to them), so
// raised hands and the top of a jump stay in the picture. The figure is framed above the stage
// bar, which stands on a band of night (game.css): zoomed in, the body passes behind that edge
// of the stage instead of under the dots and the slider. The face shot frames the whole head as
// sculpted (figure.head: chin or muzzle tip to crown, hat or ear tips), so Woolgather's muzzle
// and Stook's jaw stay above the band. A jump widens the framing from the moment it is chosen,
// at any zoom, by what it is known to need: up by the jump's peak (from its take-off speed), and
// zoomed in also down by the crouch and the landing's squash (the clips' `dip`); the face held
// still meanwhile, so the head stays in the picture through the whole jump, and the camera does
// not swing out to the whole figure for a hop.
//
// body[data-character] = the selected key, body[data-yaw] = its turntable angle (degrees),
// body[data-clip] = the clip it is playing, body[data-game-size] = "1" | "0",
// body[data-arrived] = "1" once the chosen one stands in its spot (the turntable works then).
// (The per-frame ones are written only when they change.) Nothing here acts once the screen
// has been left, even during its fade-out.

import { CAST } from "../chars/cast.js";
import { STAGE_VIEWS } from "../world/stage.js";
import { trackGestures, onSwipe, haptic } from "../engine/input.js";
import { wrapAngle, GRAVITY } from "./troupe.js";
import { h, cut, sketch, press, ICONS } from "./dom.js";
import { LINEUP_SLOT } from "./title.js";

/**
 * A carousel: the chosen one front and centre (clear of the lantern post at x 3.4 and the
 * pumpkin at x -2.25 in front of the lane), the rest in a back row, the next one on the right.
 */
const FRONT_X = 0, FRONT_Z = 0.55, BACK_X = 1.7, BACK_STEP = 1.4, BACK_Z = -1.6;
/** A back-row figure may look at most this tall on screen, as a part of the chosen one; how far back the row may go (the field rises behind it). */
const BACK_LOOKS = 0.8, BACK_Z_MAX = -4.2;
/** How dark the two in the back row get (1 = fully lit). */
const DIMMED = 0.12;
/** The moves on the card: label → clip, and how each plays. */
const MOVES = [
  { label: "Idle", clip: "idle", kind: "loop" },
  { label: "Walk", clip: "walk", kind: "loop" },
  { label: "Run", clip: "run", kind: "loop" },
  { label: "Jump", clip: "jump", kind: "jump" },
  { label: "Cheer", clip: "cheer", kind: "once" },
  { label: "Signature", clip: "signature", kind: "once" },
  { label: "Sneak", clip: "sneak", kind: "loop" },
];
const SIGNATURE_NAMES = {
  hatTip: "Tips his hat",
  capeSwirl: "Swirls his cape",
  howl: "Howls at the moon",
  strike: "Stand Post into Strike a Light",
  fullHeight: "Full Height",
  lull: "The Lull",
};
/** Turntable: radians per CSS pixel dragged, and how quickly a fling slows (1/s). */
const TURN_PER_PX = 0.011, FRICTION = 2.6;

/**
 * @param {object} ctx  the app context from main.js
 */
export function createGallery(ctx) {
  const { troupe, director, view } = ctx;
  const actors = troupe.actors;
  // The carousel's order (as in the title's line-up, left to right), for the arrows and the dots.
  const order = CAST.map((_, i) => i).sort((a, b) => (LINEUP_SLOT[a] ?? a) - (LINEUP_SLOT[b] ?? b));

  // ---- the DOM ----
  // Every control is dead once the screen has been left (its fade-out lasts a moment).
  const live = (fn) => (e) => active && fn(e);
  const back = press(h("button", { class: "btn icon back", type: "button", "aria-label": "Back", html: ICONS.back }), live(() => ctx.back()));
  const sizeBtn = press(h("button", { class: "btn chip toggle", type: "button", "aria-pressed": "false", html: `${ICONS.size}<span>Game size</span>` }), live(() => setGameSize(!gameSize)));
  cut(back, 5);
  cut(sizeBtn, 9);
  sketch(back, 13);
  sketch(sizeBtn, 17);
  const prevBtn = press(h("button", { class: "btn icon nav prev", type: "button", "aria-label": "Previous character", html: ICONS.prev }), live(() => step(-1)));
  const nextBtn = press(h("button", { class: "btn icon nav next", type: "button", "aria-label": "Next character", html: ICONS.next }), live(() => step(1)));
  const dots = h("div", { class: "dots", role: "tablist", "aria-label": "Characters" });
  const dotFor = [];
  for (const i of order) {
    const d = press(h("button", { class: "dot", type: "button", role: "tab", "aria-label": CAST[i].name }), live(() => select(i)));
    dotFor[i] = d;
    dots.append(d);
  }
  const slider = h("input", { type: "range", min: "0", max: "100", step: "1", value: "0", "aria-label": "Zoom from the whole figure to the face" });
  slider.addEventListener("input", () => active && setZoom(Number(slider.value) / 100));
  const zoomBox = h("div", { class: "zoom" }, h("span", { class: "zi", html: ICONS.body }), slider, h("span", { class: "zi", html: ICONS.face }));
  const stagebar = h("div", { class: "stagebar" }, dots, zoomBox);
  const topbar = h("div", { class: "topbar" }, back, sizeBtn);

  const nameEl = h("h2", { class: "name" });
  const roleEl = h("p", { class: "role" });
  // The blurb in two lengths: the short one (same joke, fewer words) on short screens (CSS).
  const blurbLong = h("span", { class: "long" }), blurbShort = h("span", { class: "short" });
  const blurbEl = h("p", { class: "blurb" }, blurbLong, blurbShort);
  const abilitiesEl = h("ul", { class: "abilities", "aria-label": "Abilities" });
  const heightEl = h("p", { class: "height" });
  const moveBtns = MOVES.map((m, k) => {
    const b = press(h("button", { class: "btn move", type: "button", "data-clip": m.clip }, m.label), live(() => playMove(m)));
    cut(b, 60 + k, 1.6);
    return b;
  });
  const card = h("div", { class: "card" }, h("header", {}, nameEl, roleEl), blurbEl, abilitiesEl, heightEl);
  const panel = h("aside", { class: "panel", "aria-live": "polite" }, card, h("div", { class: "moves", role: "group", "aria-label": "Moves" }, moveBtns));
  cut(panel, 3, 3);
  sketch(panel, 71, { jitter: 2.2, over: 7 });
  onSwipe(panel, (dir) => active && step(-dir, true));

  const el = h("section", { class: "screen cast", "data-for": "cast", "aria-label": "The cast" }, topbar, prevBtn, nextBtn, stagebar, panel);

  // ---- state ----
  let sel = 0, yaw = 0, yawVel = 0, dragging = false, zoom = 0, gameSize = false, loop = "idle";
  let area = { shiftX: 0, shiftY: 0, w: 1, h: 1 }; // the part of the screen not under the card
  let active = false;
  // How much the framing is widened for a cheer or a tall signature (0..1, eased), how far (m)
  // it is raised for a jump (eased), and what was last written to the body's data attributes.
  let reach = 0, framed = 0, lift = 0, sink = 0, shownYaw = NaN, shownClip = null, shownArrived = null;
  // Each character's face, followed slowly: the middle of its head (world x, y on the ground,
  // z), the head's height `h` and half-width `w` (m) as posed.
  const face = actors.map(() => ({ x: 0, y: 0, z: 0, h: 0.4, w: 0.2, live: false }));
  // The head's points in the Head bone's frame (chin or muzzle tip, snout, crown or ear tips),
  // from the model (chars/cast.js measureHead); without one, a tenth of the height above the joint.
  const headPoints = actors.map((a) => {
    const hd = a.figure.head;
    return hd ? [hd.low, hd.front, hd.top, [hd.min[0], hd.max[1], 0], [hd.max[0], hd.max[1], 0]] : [[0, -0.05 * a.height, 0.05], [0, 0.1 * a.height, 0]];
  });
  const pos = { x: 0, y: 0, z: 0 }, look = { x: 0, y: 0, z: 0 };

  // Drag to turn, pinch and wheel to zoom: only on the open stage (the canvas).
  trackGestures(ctx.canvas, {
    onDragStart() {
      if (!active) return;
      dragging = true;
      yawVel = 0;
      yaw = actors[sel].yaw; // pick it up the way it faces now
    },
    onDrag(dx) {
      if (!active || !dragging || gameSize) return;
      yaw += dx * TURN_PER_PX;
    },
    onDragEnd(vx) {
      if (!active) return;
      dragging = false;
      if (!gameSize) yawVel = Math.max(-14, Math.min(14, vx * TURN_PER_PX));
    },
    onPinch(scale) {
      if (!active || gameSize) return;
      setZoom(zoom + Math.log(scale) * 1.7);
    },
    onWheel(dy) {
      if (!active || gameSize) return;
      setZoom(zoom - dy * 0.0015);
    },
  });

  function setZoom(z) {
    zoom = Math.max(0, Math.min(1, z));
    slider.value = String(Math.round(zoom * 100));
  }

  function setGameSize(on) {
    if (gameSize && !on) yaw = 0; // back from game size: face the camera again
    gameSize = on;
    sizeBtn.setAttribute("aria-pressed", String(on));
    document.body.dataset.gameSize = on ? "1" : "0";
    slider.disabled = on;
    zoomBox.classList.toggle("off", on);
    yawVel = 0;
  }

  /** Fill the card for CAST[i]. */
  function fillCard(i) {
    const c = CAST[i], a = actors[i];
    nameEl.textContent = c.name;
    roleEl.textContent = c.role;
    blurbLong.textContent = c.blurb;
    blurbShort.textContent = c.card || c.blurb;
    abilitiesEl.replaceChildren(...c.abilities.map((t, k) => cut(h("li", { class: "chip" }, t), 90 + i * 3 + k, 1.4)));
    heightEl.textContent = `Height ${a.height.toFixed(2)} m${a.figure.fallback ? " · test puppet standing in" : ""}`;
    const sig = SIGNATURE_NAMES[a.anim.profile.signature];
    moveBtns[5].title = sig || "Signature move";
    moveBtns[5].setAttribute("aria-description", sig || "Signature move");
    panel.style.setProperty("--rim", `#${c.rim.toString(16).padStart(6, "0")}`);
    card.classList.remove("swap");
    void card.offsetWidth; // restart the fade-in
    card.classList.add("swap");
    for (const j of order) dotFor[j].setAttribute("aria-selected", String(j === i));
    document.body.dataset.character = c.key;
  }

  let marked = null;
  function markMove(clip) {
    if (clip === marked) return;
    marked = clip;
    for (let k = 0; k < moveBtns.length; k++) moveBtns[k].classList.toggle("on", moveBtns[k].dataset.clip === clip);
  }

  function playMove(m) {
    const a = actors[sel];
    if (m.kind === "loop") {
      loop = m.clip;
      a.showClip = m.clip === "idle" ? null : m.clip;
      a.cancel();
      markMove(m.clip);
    } else if (m.kind === "jump") {
      if (a.jump(4.3)) markMove("jump");
    } else if (a.act(m.clip)) markMove(m.clip);
  }

  /** Pick character i: it steps forward, the others step back into the dark. */
  function select(i) {
    if (i === sel || !CAST[i]) return;
    arrange(i, false);
    layout(); // the new card may be taller or shorter
  }

  /** Arrange the stage for character i (now = place everyone at once instead of walking). */
  function arrange(i, now) {
    sel = i;
    yaw = 0;
    yawVel = 0;
    loop = "idle";
    const n = order.length, k = order.indexOf(i);
    // The back row by the chosen one's height. The camera stands `d` in front of the chosen one
    // (as aim() frames the whole figure); a figure of height H at distance D looks H / D tall,
    // so the tallest in the back row steps far enough back to look at most BACK_LOOKS of the
    // star. The row keeps its spacing, so further back it closes in towards the star in the
    // picture instead of drifting under the top bar's buttons.
    const star = actors[i];
    let tallest = 0;
    for (const a of actors) if (a !== star) tallest = Math.max(tallest, a.height);
    const need = wholeDistance(star) * (tallest / (BACK_LOOKS * star.height) - 1); // how far behind the star
    const backZ = Math.max(BACK_Z_MAX, Math.min(BACK_Z, FRONT_Z - need));
    for (const a of actors) {
      // Steps to the right of the chosen one round the carousel, in (-n/2, n/2].
      let rel = (order.indexOf(a.index) - k + n) % n;
      if (rel > n / 2) rel -= n;
      const front = rel === 0, far = Math.abs(rel) - 1;
      a.cancel();
      a.showClip = null;
      a.control = "auto";
      a.dimTarget = front ? 1 : DIMMED;
      const x = front ? FRONT_X : Math.sign(rel) * (BACK_X + BACK_STEP * far);
      const z = front ? FRONT_Z : backZ - 0.35 * far;
      if (now) {
        a.place(x, z, 0);
        a.dim = a.dimTarget;
        a.applyLook();
      } else a.goTo(x, z, { face: 0 });
    }
    markMove("idle");
    fillCard(i);
  }

  /** The next character to the right (+1) or left (-1) on the stage, wrapping round. `buzz` for a swipe or a key (a button buzzes by itself). */
  function step(dir, buzz = false) {
    const k = order.indexOf(sel);
    select(order[(k + dir + order.length) % order.length]);
    if (buzz) haptic(10);
  }

  /**
   * Measure the part of the screen the card and the controls leave free (on enter and on
   * resize): the character is framed in it, centred by a lens shift.
   */
  function layout() {
    const W = Math.max(1, window.innerWidth), H = Math.max(1, window.innerHeight);
    const portrait = H > W;
    el.classList.toggle("portrait", portrait);
    const card = panel.getBoundingClientRect();
    // Portrait: the stage bar sits on top of the bottom sheet, whatever its height.
    if (portrait && card.height) el.style.setProperty("--sheet-h", `${Math.round(H - card.top)}px`);
    else el.style.removeProperty("--sheet-h");
    const bar = stagebar.getBoundingClientRect(), tb = topbar.getBoundingClientRect();
    const top = Math.max(6, (tb.bottom || 0) + 4);
    const bottom = Math.max(top + 80, (bar.top || H) - 10); // the top of the stage-edge band (CSS)
    const right = portrait ? W : Math.max(W * 0.4, card.left || W);
    area = { w: right, h: bottom - top, shiftX: right / 2 / W - 0.5, shiftY: 0.5 - (top + bottom) / 2 / H };
    el.style.setProperty("--stage-mid", `${Math.round((top + bottom) / 2)}px`);
  }

  /** How far the camera stands from `a` to frame the whole figure (aim() at zoom 0, no reach). */
  function wholeDistance(a) {
    const t = Math.tan((34 * Math.PI) / 360), H = Math.max(1, window.innerHeight);
    return Math.max((a.height * 1.2) / (2 * t * (area.h / H)), Math.max(0.85, a.height * 0.5) / (2 * t * (area.w / H)));
  }

  function aim(smooth) {
    const a = actors[sel];
    const H = Math.max(1, window.innerHeight);
    if (gameSize) {
      // The stroll's camera, on this character.
      const v = STAGE_VIEWS.side;
      pos.x = a.x + v.position[0];
      pos.y = v.position[1];
      pos.z = v.position[2];
      look.x = a.x + v.target[0];
      look.y = v.target[1];
      look.z = v.target[2];
      director.aim(pos, look, v.fov, { shiftX: area.shiftX, shiftY: area.shiftY, smooth });
      return;
    }
    // From the whole figure to the face: frame a box of height hb around the aim point, wide
    // enough for wb; the aim slides from the middle of the body to the face as it zooms. The face
    // box is the whole head as posed (chin or muzzle tip to crown) with a margin, so at full zoom
    // its lowest point sits just above the stage's front edge (the band under the stage bar).
    // While a cheer or a tall signature plays (`reach`), the box takes in raised hands or Pomp at
    // Full Height and the zoom gives way to it (`framed`); a jump raises the box by its peak
    // (`lift`) and, zoomed in, lowers its bottom by the crouch (`sink`; the whole figure's box
    // takes that in already), so the whole move stays between the top bar and the band.
    const z = framed;
    const fov = 34 - 8 * z, t = Math.tan((fov * Math.PI) / 360);
    const f = face[a.index], k = Math.min(1, z * 1.15);
    const bodyH = a.height * 1.2, faceH = Math.max(0.3, f.h * 1.12 + 0.06);
    const hb = Math.exp(Math.log(bodyH) + (Math.log(faceH) - Math.log(bodyH)) * z) + reach * (0.3 * a.height + 0.6) + lift + sink * k;
    const wb = Math.max(Math.max(0.85, a.height * 0.5) * (hb / bodyH), (2 * f.w + 0.12) * k);
    const cx = a.x + (f.x - a.x) * k, cz = a.z + (f.z - a.z) * k;
    const cy = a.height * 0.52 + (f.y - a.height * 0.52) * k + reach * (0.15 * a.height + 0.3) + (lift - sink * k) / 2;
    const d = Math.max(hb / (2 * t * (area.h / H)), wb / (2 * t * (area.w / H)));
    pos.x = cx;
    pos.y = cy + d * (0.01 + 0.06 * z); // about level on the whole figure (the back row's heads stay low), a little above the face
    pos.z = cz + d;
    look.x = cx;
    look.y = cy;
    look.z = cz;
    director.aim(pos, look, fov, { shiftX: area.shiftX, shiftY: area.shiftY, smooth });
  }

  /**
   * Where each face is: the span of its head's points as posed (chin or muzzle tip to crown or
   * ear tips), on the ground, followed slowly. The span is as the camera sees it: a point nearer
   * than the head's joint (Woolgather's muzzle, pointing at the lens) looks further out from it.
   * The one jumping (`hold`) keeps its face's height and span: the jump is framed by `lift` and
   * `sink`, so the camera holds still through it.
   */
  function trackFace(dt, hold = null) {
    const cam = ctx.camera.position; // where it stood last frame
    for (let n = 0; n < actors.length; n++) {
      const a = actors[n], f = face[a.index], head = a.figure.bones.Head;
      let x = a.x, y = a.height * 0.88, z = a.z, hh = 0.3 * a.height, hw = 0.25 * a.height;
      if (head) {
        head.updateWorldMatrix(true, false);
        const e = head.matrixWorld.elements, pts = headPoints[a.index];
        const depth = Math.max(0.3, cam.z - e[14]);
        let lo = Infinity, hi = -Infinity, wx = 0;
        for (let i = 0; i < pts.length; i++) {
          const p = pts[i];
          const near = depth / Math.max(0.3 * depth, cam.z - (e[2] * p[0] + e[6] * p[1] + e[10] * p[2] + e[14]));
          const py = cam.y + (e[1] * p[0] + e[5] * p[1] + e[9] * p[2] + e[13] - cam.y) * near;
          const px = (e[0] * p[0] + e[4] * p[1] + e[8] * p[2]) * near;
          if (py < lo) lo = py;
          if (py > hi) hi = py;
          wx = Math.max(wx, Math.abs(px));
        }
        x = e[12];
        y = (lo + hi) / 2 - a.y;
        z = e[14];
        hh = hi - lo;
        hw = wx;
      }
      const k = dt > 0 && f.live ? 1 - Math.exp(-dt * 2.5) : 1, ky = a === hold && f.live ? 0 : k;
      f.x += (x - f.x) * k;
      f.y += (y - f.y) * ky;
      f.z += (z - f.z) * k;
      f.h += (hh - f.h) * ky;
      f.w += (hw - f.w) * k;
      f.live = true;
    }
  }

  return {
    name: "cast",
    el,
    layout,
    enter(params = {}, from) {
      active = true;
      setGameSize(false);
      setZoom(0);
      const i = Number.isInteger(params.c) && CAST[params.c] ? params.c : sel;
      arrange(i, !from || from === "stroll");
      layout();
      trackFace(0);
      aim(0.9);
      if (!from || from === "stroll") director.snap();
    },
    exit() {
      active = false;
      dragging = false;
      yawVel = 0;
      reach = framed = lift = sink = 0;
      shownYaw = NaN;
      shownClip = shownArrived = null;
      delete document.body.dataset.character;
      delete document.body.dataset.yaw;
      delete document.body.dataset.clip;
      delete document.body.dataset.arrived;
      delete document.body.dataset.gameSize;
      for (const a of actors) {
        a.showClip = null;
        a.cancel();
      }
    },
    update(dt) {
      const keys = ctx.keys;
      if (keys.take("ArrowRight", "KeyD")) step(1, true);
      if (keys.take("ArrowLeft", "KeyA")) step(-1, true);
      if (keys.take("KeyG")) setGameSize(!gameSize);
      if (keys.held("Equal", "NumpadAdd")) setZoom(zoom + dt * 0.8);
      if (keys.held("Minus", "NumpadSubtract")) setZoom(zoom - dt * 0.8);
      const a = actors[sel];
      // The turntable: free spin with friction; game size turns them to face right.
      if (gameSize) {
        yaw += wrapAngle(Math.PI / 2 - yaw) * (1 - Math.exp(-dt * 5));
      } else if (!dragging) {
        yaw += yawVel * dt;
        yawVel *= Math.exp(-FRICTION * dt);
        if (Math.abs(yawVel) < 0.02) yawVel = 0;
      }
      if (a.arrived && a.mode !== "air") {
        if (dragging || yawVel) {
          // In the hand: it turns exactly with the finger.
          a.faceYaw = null;
          a.yaw = wrapAngle(yaw);
        } else a.faceYaw = wrapAngle(yaw); // let go: it settles there by itself (eased)
      }
      // The button that is lit follows what is actually playing.
      if (!a.action && a.mode === "ground") markMove(loop);
      // Widen the framing at once for a cheer (or as much as the character's signature asks: the
      // signature clip's `reach`, Pomp's Full Height all of it), and ease back once it is over.
      // A jump raises it by the jump's peak (from its take-off speed) from the moment it is
      // chosen and lets go of that as it lands; it lowers it by the crouch and the landing's
      // squash (the clips' `dip`) until it stands again.
      const wide = a.action === "cheer" ? 1 : a.action === "signature" ? a.anim.info("signature")?.reach || 0 : 0;
      reach += (wide - reach) * (1 - Math.exp(-dt * (wide > reach ? 7 : 4)));
      const jumping = a.mode === "windup" || a.mode === "air" || a.mode === "landing";
      const peak = a.mode === "windup" || a.mode === "air" ? (a.power * a.power) / (2 * GRAVITY) + 0.05 : 0;
      const crouch = jumping ? a.anim.info("jump")?.dip || 0 : 0;
      const dip = a.mode === "windup" ? crouch : jumping ? Math.max(crouch, a.anim.info("land")?.dip || 0) : 0;
      lift += (peak - lift) * (1 - Math.exp(-dt * (peak > lift ? 12 : 6)));
      sink = dip > sink ? dip : sink + (dip - sink) * (1 - Math.exp(-dt * 6)); // the crouch comes at once
      framed = zoom * (1 - reach);
      trackFace(dt, jumping ? a : null);
      // Through a jump the camera keeps up quickly (the head rises within half a second of the
      // press), so it is already framing the peak when he gets there.
      aim(jumping ? 0.06 : director.distanceToGo > 1.5 ? 0.7 : 0.32);
      // For the browser test: written only when they change (no strings made per frame).
      const deg = Math.round((wrapAngle(a.yaw) * 180) / Math.PI), clip = a.anim.current || "", arrived = a.arrived;
      if (deg !== shownYaw) document.body.dataset.yaw = String((shownYaw = deg));
      if (clip !== shownClip) document.body.dataset.clip = shownClip = clip;
      if (arrived !== shownArrived) document.body.dataset.arrived = (shownArrived = arrived) ? "1" : "0";
    },
    /** Usable once the chosen character has stepped forward. */
    ready: () => actors[sel].arrived,
    onBack() {
      ctx.go("title");
      return true;
    },
    /** For tests and the debug hook. */
    get state() {
      return { sel, key: CAST[sel].key, name: CAST[sel].name, yaw: (wrapAngle(actors[sel].yaw) * 180) / Math.PI, zoom, gameSize, clip: actors[sel].anim.current, distance: Math.hypot(director.now.position[0] - actors[sel].x, director.now.position[2] - actors[sel].z) };
    },
    next: () => step(1, true),
    prev: () => step(-1, true),
    select,
  };
}
