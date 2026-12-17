// The play screen's touch controls (design.md §3.1): a landscape phone held in both hands. The
// left thumb has ◀ and ▶; the right thumb an arc round the bottom-right corner with Attack
// (nearest), Jump, Dodge, Hands, Cup and Staff; Run is a toggle in the top-right corner and
// Pause sits top-left. Every control keeps clear of the cut-outs (game.css places them from
// --edge-l/r/b/t, which include --cut-*), and each one's hit target is its size + 8 px.
//
// What shows when is a data attribute on the pad's root, so the DOM stays still between context
// changes (no animated layers over the canvas): data-mode = explore | posted | grabbed | dead |
// done, and data-hands = plant | lamp | latch | rung | pull | drop for the Hands icon. Posted: the
// pad dims and cannot be used, Jump becomes Leap, Hands Drop, Attack Strike a Light with a ring
// that fills with the charge; Cup, Dodge and Staff hide. Grabbed: Attack and Dodge become Shake
// with a ring of 5 pips; the rest dims. Dead: every control hides. The rings are CSS
// conic-gradients set through --k, at most 10 times a second (setRing).
//
//   const pad = createPlaypad({ active: () => boolean, onPause })
//   pad.el                       the controls (append to the screen)
//   pad.dir                      −1 | 0 | +1 from ◀ ▶ (the last one pressed wins while both are held)
//   pad.runHeld                  a tap, release and hold within 0.3 s on ◀ or ▶: runs while held
//   pad.run                      the Run toggle
//   pad.held(name)               "attack" | "jump" | "dodge" | "hands" | "cup" | "staff"
//   pad.take(name)               a press since the last take (each press counted once)
//   pad.takeUp(name)             a release since the last takeUp
//   pad.cupTap()                 Cup let go within 0.3 s of the press (a tap: it toggles)
//   pad.setMode(mode), pad.setHands(kind), pad.setRing(k, now)   (k 0..1; now in s)
//   pad.release()                let go of everything (the app was paused, the screen left)

import { holdButton, haptic } from "../engine/input.js";
import { h, ICONS } from "./dom.js";

/** A tap, release and hold on ◀ ▶ within this long (ms) runs while held; Cup let go within it toggles. */
export const TAP_MS = 300;
/** The rings are redrawn at most this often (s). */
const RING_EVERY = 0.1;

/** What Hands does, by context (its icon and its label). */
const HANDS = {
  plant: "Plant the staff (hold)",
  lamp: "Light the lamp",
  latch: "Lift the latch (hold)",
  rung: "Climb the post",
  pull: "Pull the staff (tap) or climb it (hold)",
  drop: "Drop off the post",
};

/**
 * @param {{ active?: () => boolean, onPause?: () => void }} [options]
 */
export function createPlaypad({ active = () => true, onPause = () => {} } = {}) {
  const icon = (name) => h("span", { class: `i i-${name}`, html: ICONS[name] });
  const ctl = (cls, label, ...kids) => h("button", { class: `ctl ${cls}`, type: "button", "aria-label": label }, ...kids);

  const left = ctl("dir left", "Walk left", icon("left"));
  const right = ctl("dir right", "Walk right", icon("right"));
  const ring = h("span", { class: "ring", "aria-hidden": "true" });
  const attack = ctl("act attack", "Attack", ring, icon("attack"), icon("strike"), icon("shake"));
  const jump = ctl("act jump", "Jump", icon("jump"));
  const dodgeRing = h("span", { class: "ring", "aria-hidden": "true" });
  const dodge = ctl("act dodge", "Dodge", dodgeRing, icon("dodge"), icon("shake"));
  const hands = ctl("act hands", HANDS.plant, ...Object.keys(HANDS).map(icon));
  const cup = ctl("act cup", "Cup the flame", icon("cup"));
  const staff = ctl("act staff", "Draw or stow the staff", icon("staff"));
  const run = ctl("run", "Run", h("span", { class: "i", html: ICONS.run }), h("span", { class: "lbl" }, "Run"));
  run.setAttribute("aria-pressed", "false");
  const pause = ctl("pause", "Pause", icon("pause"));

  const el = h(
    "div",
    { class: "playpad", "data-mode": "explore", "data-hands": "plant" },
    h("div", { class: "pad", role: "group", "aria-label": "Walk" }, left, right),
    h("div", { class: "arc", role: "group", "aria-label": "Actions" }, attack, jump, dodge, hands, cup, staff),
    h("div", { class: "run-corner" }, run),
    h("div", { class: "pause-corner" }, pause),
  );

  // A mouse press does not move the keyboard focus onto a control, and a click lets go of it,
  // so the keyboard always reaches the game.
  for (const b of [left, right, attack, jump, dodge, hands, cup, staff, run, pause]) {
    b.addEventListener("mousedown", (e) => e.preventDefault());
    b.addEventListener("click", (e) => e.detail > 0 && b.blur());
  }

  let mode = "explore", handsKind = "plant", runOn = false;
  // ◀ ▶: the last one pressed wins; a quick tap then hold runs.
  let lastDir = 0, runHold = false;
  const dirState = { [-1]: { down: 0, up: -1e9, tap: false }, [1]: { down: 0, up: -1e9, tap: false } };
  const dirDown = (d) => {
    if (!active() || mode === "posted" || mode === "dead") return;
    const s = dirState[d], now = performance.now();
    runHold = s.tap && now - s.up < TAP_MS;
    s.down = now;
    lastDir = d;
    haptic(10);
  };
  const dirUp = (d) => {
    const s = dirState[d], now = performance.now();
    s.tap = now - s.down < TAP_MS;
    s.up = now;
    if (lastDir === d) runHold = false;
  };
  const padL = holdButton(left, { onDown: () => dirDown(-1), onUp: () => dirUp(-1) });
  const padR = holdButton(right, { onDown: () => dirDown(1), onUp: () => dirUp(1) });

  // The action buttons: held state, press and release edges.
  const names = ["attack", "jump", "dodge", "hands", "cup", "staff"];
  const pressed = {}, released = {}, downAt = {};
  let cupTapped = false;
  const holds = {};
  for (const [name, b] of [["attack", attack], ["jump", jump], ["dodge", dodge], ["hands", hands], ["cup", cup], ["staff", staff]]) {
    pressed[name] = false;
    released[name] = false;
    downAt[name] = 0;
    holds[name] = holdButton(b, {
      onDown: () => {
        if (!active() || mode === "dead" || mode === "done") return;
        pressed[name] = true;
        downAt[name] = performance.now();
        // Each press of a mash is a short tick; a hit, a jump or a dodge a little more.
        haptic(mode === "grabbed" && (name === "attack" || name === "dodge") ? 8 : 12);
      },
      onUp: () => {
        released[name] = true;
        if (name === "cup" && performance.now() - downAt.cup < TAP_MS) cupTapped = true;
      },
    });
  }

  const setRun = (on) => {
    runOn = on;
    run.setAttribute("aria-pressed", String(on));
  };
  run.addEventListener("click", (e) => {
    e.preventDefault();
    if (active()) setRun(!runOn);
  });
  run.addEventListener("pointerdown", () => haptic(12));
  pause.addEventListener("click", (e) => {
    e.preventDefault();
    if (active()) onPause();
  });
  pause.addEventListener("pointerdown", () => haptic(12));

  let ringAt = -1, ringK = -1;
  const labels = {
    explore: { attack: "Attack", jump: "Jump", dodge: "Dodge" },
    posted: { attack: "Strike a Light", jump: "Leap off", dodge: "Dodge" },
    grabbed: { attack: "Shake free", jump: "Jump", dodge: "Shake free" },
  };

  return {
    el,
    get dir() {
      if (mode === "posted" || mode === "dead" || mode === "done") return 0;
      const l = padL.held, r = padR.held;
      return l && r ? lastDir : l ? -1 : r ? 1 : 0;
    },
    get runHeld() {
      return runHold && (padL.held || padR.held);
    },
    get run() {
      return runOn;
    },
    set run(on) {
      setRun(!!on);
    },
    held: (name) => !!holds[name]?.held && mode !== "dead",
    take(name) {
      const p = pressed[name];
      pressed[name] = false;
      return p;
    },
    takeUp(name) {
      const r = released[name];
      released[name] = false;
      return r;
    },
    cupTap() {
      const t = cupTapped;
      cupTapped = false;
      return t;
    },
    /** explore | posted | grabbed | dead | done */
    setMode(m) {
      if (m === mode) return;
      mode = m;
      el.dataset.mode = m;
      const l = labels[m] || labels.explore;
      attack.setAttribute("aria-label", l.attack);
      jump.setAttribute("aria-label", l.jump);
      dodge.setAttribute("aria-label", l.dodge);
      hands.setAttribute("aria-label", m === "posted" ? HANDS.drop : HANDS[handsKind]);
      ringK = -1;
      if (m !== "explore") runHold = false;
    },
    get mode() {
      return mode;
    },
    /** plant | lamp | latch | rung | pull | drop */
    setHands(kind) {
      if (kind === handsKind || !HANDS[kind]) return;
      handsKind = kind;
      el.dataset.hands = kind;
      if (mode !== "posted") hands.setAttribute("aria-label", HANDS[kind]);
    },
    /** The Strike charge (posted) or the shake's presses (grabbed, k = presses / 5), redrawn at most every RING_EVERY s. */
    setRing(k, now) {
      const q = Math.round(Math.min(1, Math.max(0, k)) * 100) / 100;
      if (q === ringK || (now - ringAt < RING_EVERY && ringAt >= 0)) return;
      ringK = q;
      ringAt = now;
      el.style.setProperty("--k", String(q));
    },
    release() {
      padL.release();
      padR.release();
      for (const n of names) {
        holds[n].release();
        pressed[n] = released[n] = false;
      }
      runHold = false;
      cupTapped = false;
    },
    /** Every button, for tests and focus. */
    buttons: { left, right, attack, jump, dodge, hands, cup, staff, run, pause },
  };
}
