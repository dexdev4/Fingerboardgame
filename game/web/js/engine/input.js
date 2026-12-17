// Input helpers for touch, mouse and keyboard, all on pointer events (so a finger, a mouse and
// a pen behave the same) and none allocating per frame.
//
//   const keys = createKeys();                 keys.held("ArrowLeft", "KeyA"), keys.take("Space"), keys.flush(), keys.clear()
//   const pad = holdButton(el, { onDown, onUp });   pad.held while a pointer is down on el
//   trackGestures(el, { onDrag, onDragEnd, onPinch, onTap, onWheel })
//       one-finger drag (dx, dy in CSS px since the last move, plus a release velocity in px/s),
//       two-finger pinch (scale factor since the last move), a tap (short and still), the wheel
//   onSwipe(el, onSwipe)                       a quick horizontal flick: onSwipe(-1 | +1)
//   haptic(ms)                                 a short buzz in the Android app (no-op elsewhere)

/** A short vibration through the Android shell, if there is one. */
export function haptic(ms = 12) {
  try {
    window.AndroidBridge?.vibrate?.(ms);
  } catch {
    /* the bridge is optional */
  }
}

/** Keys that activate a focused button: pressed on one, they belong to the button, not the game. */
const ACTIVATE = new Set(["Space", "Enter", "NumpadEnter"]);

/**
 * Keyboard state by KeyboardEvent.code. held() is true while any of the codes is down;
 * take() reports a press once (for jump and other one-off actions); flush() forgets presses
 * nobody took (main.js calls it on every screen change, so a key pressed on one screen is never
 * acted on by the next). Everything is released when the window loses focus, so a key never
 * sticks after an alt-tab. Typing in a text field is ignored, and so are Space and Enter on a
 * focused button (they press the button).
 */
export function createKeys(target = globalThis.window) {
  const down = new Set(), pressed = new Set();
  const ignore = (e) => {
    const el = e.target;
    if (typeof HTMLElement === "undefined" || !(el instanceof HTMLElement)) return false;
    if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return true;
    return ACTIVATE.has(e.code) && el instanceof HTMLButtonElement;
  };
  const onDown = (e) => {
    if (ignore(e) || e.ctrlKey || e.metaKey || e.altKey) return;
    if (!e.repeat) pressed.add(e.code);
    down.add(e.code);
  };
  const onUp = (e) => down.delete(e.code);
  const clear = () => {
    down.clear();
    pressed.clear();
  };
  target.addEventListener("keydown", onDown);
  target.addEventListener("keyup", onUp);
  globalThis.window?.addEventListener("blur", clear);
  return {
    held(...codes) {
      for (let i = 0; i < codes.length; i++) if (down.has(codes[i])) return true;
      return false;
    },
    take(...codes) {
      let hit = false;
      for (let i = 0; i < codes.length; i++) if (pressed.delete(codes[i])) hit = true;
      return hit;
    },
    /** Forget the presses nobody has taken (keys still held stay held). */
    flush() {
      pressed.clear();
    },
    clear,
    dispose() {
      target.removeEventListener("keydown", onDown);
      target.removeEventListener("keyup", onUp);
      globalThis.window?.removeEventListener("blur", clear);
    },
  };
}

/**
 * A button that counts as held while a pointer is down on it (each button follows its own
 * pointer, so two thumbs work at once). Sliding a finger off the button releases it.
 * @param {HTMLElement} el
 * @param {{ onDown?: () => void, onUp?: () => void }} [handlers]
 */
export function holdButton(el, { onDown, onUp } = {}) {
  let pointer = null;
  const press = (e) => {
    if (e.button > 0 || pointer !== null) return;
    e.preventDefault();
    pointer = e.pointerId;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointers cannot be captured */
    }
    el.classList.add("held");
    onDown?.();
  };
  const release = (e) => {
    if (pointer === null || (e && e.pointerId !== pointer)) return;
    pointer = null;
    el.classList.remove("held");
    onUp?.();
  };
  // With pointer capture, "leaving" is judged by position: a thumb that slides off lets go.
  const move = (e) => {
    if (pointer === null || e.pointerId !== pointer) return;
    const r = el.getBoundingClientRect(), m = 18;
    if (e.clientX < r.left - m || e.clientX > r.right + m || e.clientY < r.top - m || e.clientY > r.bottom + m) release(e);
  };
  el.addEventListener("pointerdown", press);
  el.addEventListener("pointerup", release);
  el.addEventListener("pointercancel", release);
  el.addEventListener("lostpointercapture", release);
  el.addEventListener("pointermove", move);
  el.addEventListener("contextmenu", (e) => e.preventDefault());
  return {
    get held() {
      return pointer !== null;
    },
    /** Let go (when the screen changes or the app pauses). */
    release() {
      if (pointer !== null) release(null);
    },
  };
}

/**
 * One-finger drags, two-finger pinches, taps and the mouse wheel on an element.
 * @param {HTMLElement} el
 * @param {{ onDragStart?: () => void, onDrag?: (dx: number, dy: number) => void,
 *   onDragEnd?: (vx: number, vy: number) => void, onPinch?: (scale: number) => void,
 *   onTap?: (x: number, y: number) => void, onWheel?: (deltaY: number) => void }} handlers
 */
export function trackGestures(el, handlers) {
  const pts = new Map(); // pointerId → { x, y, t, x0, y0, t0 }
  let mode = "none", pinchDist = 0, vx = 0, vy = 0, moved = 0;
  const dist = () => {
    const [a, b] = [...pts.values()];
    return Math.hypot(a.x - b.x, a.y - b.y);
  };
  const down = (e) => {
    if (e.button > 0) return;
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* synthetic pointers cannot be captured */
    }
    const now = stamp(e);
    pts.set(e.pointerId, { x: e.clientX, y: e.clientY, t: now, x0: e.clientX, y0: e.clientY, t0: now });
    if (pts.size === 1) {
      mode = "drag";
      vx = vy = moved = 0;
      handlers.onDragStart?.();
    } else if (pts.size === 2) {
      if (mode === "drag") handlers.onDragEnd?.(0, 0);
      mode = "pinch";
      pinchDist = dist();
    }
  };
  const move = (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    const now = stamp(e), dx = e.clientX - p.x, dy = e.clientY - p.y, dt = Math.max(1, now - p.t);
    p.x = e.clientX;
    p.y = e.clientY;
    p.t = now;
    if (mode === "drag") {
      moved += Math.abs(dx) + Math.abs(dy);
      // Release velocity: an average over the last ~80 ms of moves.
      const k = Math.min(1, dt / 80);
      vx += ((dx / dt) * 1000 - vx) * k;
      vy += ((dy / dt) * 1000 - vy) * k;
      handlers.onDrag?.(dx, dy);
    } else if (mode === "pinch" && pts.size >= 2) {
      const d = dist();
      if (pinchDist > 0 && d > 0) handlers.onPinch?.(d / pinchDist);
      pinchDist = d;
    }
  };
  const up = (e) => {
    const p = pts.get(e.pointerId);
    if (!p) return;
    pts.delete(e.pointerId);
    const now = stamp(e);
    if (mode === "drag") {
      const still = now - p.t > 90; // held still before letting go: no fling
      if (moved < 8 && now - p.t0 < 350) handlers.onTap?.(p.x, p.y);
      handlers.onDragEnd?.(still ? 0 : vx, still ? 0 : vy);
      mode = "none";
    } else if (mode === "pinch" && pts.size < 2) {
      mode = "none"; // the finger left behind does not start a drag
    }
    if (!pts.size) mode = "none";
  };
  const wheel = (e) => {
    if (!handlers.onWheel) return;
    e.preventDefault();
    handlers.onWheel(e.deltaY * (e.deltaMode === 1 ? 33 : 1));
  };
  el.addEventListener("pointerdown", down);
  el.addEventListener("pointermove", move);
  el.addEventListener("pointerup", up);
  el.addEventListener("pointercancel", up);
  el.addEventListener("wheel", wheel, { passive: false });
  return {
    get active() {
      return mode !== "none";
    },
    dispose() {
      el.removeEventListener("pointerdown", down);
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", up);
      el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel);
    },
  };
}

/**
 * A quick horizontal flick on an element (like turning a card): more sideways than up or down,
 * at least `distance` px, within `time` ms. Calls onSwipe(-1) for a flick to the left, +1 right.
 */
export function onSwipe(el, handler, { distance = 50, time = 450 } = {}) {
  let start = null;
  el.addEventListener("pointerdown", (e) => {
    start = e.isPrimary ? { x: e.clientX, y: e.clientY, t: stamp(e), id: e.pointerId } : null;
  });
  const end = (e) => {
    if (!start || e.pointerId !== start.id) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y, dt = stamp(e) - start.t;
    start = null;
    if (dt < time && Math.abs(dx) > distance && Math.abs(dx) > 1.6 * Math.abs(dy)) handler(Math.sign(dx));
  };
  el.addEventListener("pointerup", end);
  el.addEventListener("pointercancel", () => (start = null));
}

/** When an input event happened (ms, the page's clock): its own time stamp, not when it was handled. */
function stamp(e) {
  return e.timeStamp > 0 ? e.timeStamp : performance.now();
}
