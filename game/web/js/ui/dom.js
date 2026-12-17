// Small DOM helpers shared by the screens: element building, the hand-made look (cut-out
// shapes and sketched frames, seeded so every element has its own crooked shape but the same
// one on every run), the icons, and button wiring with a short buzz on Android.
//
//   h("button", { class: "big", onclick }, "Text", child...)   build an element
//   cut(el, seed, wobble)        a hand-cut fill shape (sets the --cut clip-path polygon)
//   sketch(el, seed)             a thin sketched frame around el (an SVG redrawn when it resizes)
//   ICONS.name                   inline SVG markup (stroke = currentColor)
//   press(el, fn)                click/tap handler with haptics

import { haptic } from "../engine/input.js";

/** A small seeded random generator (mulberry32): the same crooked shapes every run. */
export function seeded(seed) {
  let a = (seed * 2654435761) >>> 0 || 1;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Build an element: h(tag, attributes, ...children). Attributes starting with "on" become
 * listeners, `class`, `style` (string) and `data-*`/`aria-*` are set as attributes, `html`
 * sets innerHTML; children are elements or strings.
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === "html") el.innerHTML = v;
    else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c !== null && c !== undefined && c !== false) el.append(c instanceof Node ? c : document.createTextNode(String(c)));
  return el;
}

/** A hand-cut quadrilateral-ish polygon (percentages) for clip-path: corners nicked, edges askew. */
export function cutPolygon(seed, wobble = 2.4) {
  const r = seeded(seed);
  const j = (k = 1) => ((r() - 0.5) * 2 * wobble * k).toFixed(2);
  const p = (x, y) => `calc(${x}% + ${j(0.5)}px) calc(${y}% + ${j(0.5)}px)`;
  const pts = [
    [0 + Math.abs(+j()), 0 + Math.abs(+j())],
    [38 + +j(4), 0 + Math.abs(+j(0.6))],
    [100 - Math.abs(+j()), 0 + Math.abs(+j(1.4))],
    [100 - Math.abs(+j(0.7)), 52 + +j(4)],
    [100 - Math.abs(+j(1.2)), 100 - Math.abs(+j())],
    [61 + +j(4), 100 - Math.abs(+j(0.6))],
    [0 + Math.abs(+j(1.4)), 100 - Math.abs(+j(1.2))],
    [0 + Math.abs(+j(0.7)), 47 + +j(4)],
  ];
  return `polygon(${pts.map(([x, y]) => p(x, y)).join(", ")})`;
}

/** Give an element a hand-cut fill shape (its ::before uses clip-path: var(--cut)). */
export function cut(el, seed, wobble) {
  el.style.setProperty("--cut", cutPolygon(seed, wobble));
  el.classList.add("cut");
  return el;
}

const SVGNS = "http://www.w3.org/2000/svg";
const sketched = new Map();
const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver((entries) => {
  for (const e of entries) drawSketch(e.target);
});

/** The sketch lines for a w×h box: each side its own slightly bowed stroke, overshooting the corners. */
function sketchPath(w, h, seed, jitter, over) {
  const r = seeded(seed);
  const n = (k = 1) => (r() - 0.5) * 2 * jitter * k;
  const corners = [[n(), n()], [w + n(), n()], [w + n(), h + n()], [n(), h + n()]];
  let d = "";
  for (let i = 0; i < 4; i++) {
    const [ax, ay] = corners[i], [bx, by] = corners[(i + 1) % 4];
    const len = Math.hypot(bx - ax, by - ay) || 1, ux = (bx - ax) / len, uy = (by - ay) / len;
    const o0 = over * (0.3 + r()), o1 = over * (0.3 + r());
    const sx = ax - ux * o0, sy = ay - uy * o0, ex = bx + ux * o1, ey = by + uy * o1;
    const bow = n(0.9) + (r() - 0.5) * Math.min(6, len * 0.02);
    const mx = (sx + ex) / 2 - uy * bow, my = (sy + ey) / 2 + ux * bow;
    d += `M${sx.toFixed(1)} ${sy.toFixed(1)}Q${mx.toFixed(1)} ${my.toFixed(1)} ${ex.toFixed(1)} ${ey.toFixed(1)}`;
  }
  return d;
}

function drawSketch(el) {
  const s = sketched.get(el);
  if (!s) return;
  const w = el.offsetWidth, hgt = el.offsetHeight;
  if (!w || !hgt || (w === s.w && hgt === s.h)) return;
  s.w = w;
  s.h = hgt;
  const pad = 8;
  s.svg.setAttribute("viewBox", `${-pad} ${-pad} ${w + 2 * pad} ${hgt + 2 * pad}`);
  s.svg.setAttribute("width", w + 2 * pad);
  s.svg.setAttribute("height", hgt + 2 * pad);
  s.path.setAttribute("d", sketchPath(w, hgt, s.seed, s.jitter, s.over));
}

/**
 * Draw a thin sketched frame around an element (redrawn whenever it changes size).
 * @param {HTMLElement} el
 * @param {number} seed
 * @param {{ jitter?: number, over?: number, className?: string }} [options]
 */
export function sketch(el, seed, { jitter = 1.6, over = 4, className = "" } = {}) {
  const svg = document.createElementNS(SVGNS, "svg");
  svg.setAttribute("class", `sketch ${className}`.trim());
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(SVGNS, "path");
  svg.append(path);
  el.append(svg);
  el.classList.add("sketched");
  sketched.set(el, { svg, path, seed, jitter, over, w: 0, h: 0 });
  observer?.observe(el);
  requestAnimationFrame(() => drawSketch(el));
  return el;
}

/** Redraw every sketched frame whose box has changed (after a screen becomes visible). */
export function refreshSketches(root = document) {
  for (const el of sketched.keys()) if (root.contains(el)) drawSketch(el);
}

/**
 * Wire a button: fn runs on click (mouse, touch or keyboard) with a short buzz on Android.
 * The buzz is on pointerdown so it is felt at once.
 */
export function press(el, fn) {
  el.addEventListener("pointerdown", () => haptic(12));
  el.addEventListener("click", (e) => {
    e.preventDefault();
    fn(e);
  });
  return el;
}

// Hand-drawn icons: every line a little off true, round caps. viewBox 0 0 48 48.
const svg = (body, extra = "") => `<svg class="icon" viewBox="0 0 48 48" aria-hidden="true" ${extra}>${body}</svg>`;
export const ICONS = {
  back: svg(`<path d="M29.5 11.5 16.8 24.3l13.4 12.6" /><path d="M17.6 24.1c6.8-.4 13.5.3 20 .6" />`),
  prev: svg(`<path d="M28.6 10.4 15.5 24.2 29.4 37.3" />`),
  next: svg(`<path d="M19.2 10.8 32.6 23.7 18.7 37.6" />`),
  left: svg(`<path d="M30.2 9.8 13.6 24.4l16.9 13.9" /><path d="M30.4 10.1c.6 9.4.2 18.8 0 28.1" />`, `data-fill="1"`),
  right: svg(`<path d="M17.6 9.6 34.5 24.1 17.2 38.5" /><path d="M17.5 9.9c-.5 9.6-.1 19 .1 28.4" />`, `data-fill="1"`),
  // A hop: an arc arrow springing up and over, above a short line of ground.
  jump: svg(`<path d="M9.8 32.6c3.1-10.6 8.6-16.6 14.4-16.9 6-.3 10.9 5.1 13.9 12.6" /><path d="M31.9 27.1l6.4 2.3 1.3-6.8" /><path d="M8.6 39.4c10.4-.7 20.6-.5 30.9.3" />`),
  flourish: svg(`<path d="M24.4 8.6c.9 6.7 2.6 11.4 8.4 15.1-5.9 3.1-7.9 8.1-8.7 15.6-1.4-7.3-3.4-12.5-9.5-15.3 6.3-3 8.6-8.4 9.8-15.4Z" /><path d="M36.1 9.4c.3 2.4 1 3.6 3.1 4.6-2.2.9-2.9 2.3-3.2 4.6-.4-2.4-1.3-3.6-3.3-4.6 2.1-1 3-2.3 3.4-4.6Z" />`),
  run: svg(`<path d="M12.2 13.8 22.6 24l-10.9 10.4" /><path d="M24.6 13.4 35.4 24.2 24.4 34.6" />`),
  body: svg(`<circle cx="24" cy="11.5" r="4.6" /><path d="M24.2 16.5c-.3 6.4-.1 12.3.2 17.6M15.6 22.4c5.6-1.5 11.4-1.6 17.1-.3M24.3 33.8l-5.6 9.5M24.4 33.9l5.2 9.4" />`),
  face: svg(`<path d="M24.1 8.4c8.2.1 13.2 6.3 13 15.1-.2 9.4-5.7 16.2-13.4 16.1-7.6-.2-12.9-6.9-12.8-16.3.1-8.6 5.2-14.9 13.2-14.9Z" /><path d="M18.4 21.6h.2M29.5 21.2h.2M18.6 30.4c3.6 2.2 7.4 2.1 10.9-.3" />`),
  size: svg(`<path d="M9.6 18.4V9.7h8.9M38.5 18.1V9.4h-8.7M9.4 29.8v8.7h8.8M38.6 30.2v8.4h-8.9" /><path d="M24.1 18.8v10.6M20.6 24.2h7.3" />`),
  // The play screen's controls (ui/playpad.js).
  // Attack: the staff thrust forward, the hook at its head, two lines of speed behind it.
  attack: svg(`<path d="M8.6 33.8 36.4 15.2" /><path d="M36.2 15.4c2.9-2.4 5.6-1.7 6.1.6.4 2-1.1 3.6-3.4 3.4" /><path d="M7.9 22.4l7.6-4.6M12.6 40.2l8.4-5.1" />`),
  // Strike a Light: a flame bursting into rays.
  strike: svg(`<path d="M24.2 13.6c4.8 5.9 6.6 10.5 5.6 14.5-.9 3.4-3.4 5.3-5.8 5.3-3 0-5.4-2.4-5.6-5.9-.2-3.9 2.5-8 5.8-13.9Z" /><path d="M24.1 5.2v3.6M37.9 11.4l-2.6 2.5M42.6 25.6h-3.7M10.2 11.2l2.7 2.6M5.6 25.8h3.6M24.3 39.2v3.4" />`),
  // Shake free: a zig-zag between two arrow heads.
  shake: svg(`<path d="M8.8 24.4l5.4-6.9 5.6 13.2 5.7-13.4 5.4 13.1 5.6-12.8 3.6 6.6" /><path d="M10.2 13.4 5.9 18.1l4.1 4.8M37.8 25.4l4.3 4.6-4.1 4.7" />`),
  // Dodge: a quick hop back, an arc arrow curling away behind a short line of ground.
  dodge: svg(`<path d="M35.6 32.4c-1.6-9.8-6.4-15.6-12.6-15.9-5.4-.3-9.9 3.6-12.4 9.4" /><path d="M16.4 25.4l-6.1 1.4-1.6-6.4" /><path d="M7.9 39.6c10.6-.6 21.3-.4 32.4.4" />`),
  // Hands, by what they would do: plant the staff (a post going into the ground), light a lamp
  // (a lantern), lift a latch (a bar and an arrow up), climb an empty post (a post with a rung),
  // pull the staff out of the ground, drop off the post.
  plant: svg(`<path d="M24.1 6.4c.3 10.2.1 20.4-.2 30.6" /><path d="M18.6 26.8l5.4 6.6 5.6-6.5" /><path d="M8.9 39.8c10.2-.9 20.4-.8 30.5.2" />`),
  lamp: svg(`<path d="M20.4 9.6c.1-2.6 1.6-3.9 3.7-3.9 2.2.1 3.6 1.5 3.6 4" /><path d="M15.6 12.8l16.9-.4-1.3 24.6-14.4.3z" /><path d="M24.2 18.9c2.7 3.4 3.5 5.8 3 7.6-.5 1.9-1.9 2.9-3.1 2.9-1.4 0-2.7-1.1-2.9-3-.2-2 1.4-4.3 3-7.5Z" /><path d="M13.6 40.2l20.9-.4" />`),
  latch: svg(`<path d="M7.6 30.4c11.2-.7 22.1-.6 33 .3" /><path d="M24.3 26.2c-.2-6.6-.1-12.8.2-18.6" /><path d="M18.9 13.1l5.6-6.2 5.4 6.4" /><path d="M9.8 37.6c9.6-.5 19.1-.4 28.6.2" />`),
  rung: svg(`<path d="M24.2 6.8c.4 11.3.2 22.6-.3 33.6" /><path d="M11.4 15.6c8.4-.6 16.8-.6 25.3.2" /><path d="M16.2 28.6l7.6-5.6 7.9 5.4" />`),
  pull: svg(`<path d="M24.1 41.4c-.3-10.3-.1-20.5.3-30.8" /><path d="M18.4 16.3l6.1-6.6 5.8 6.8" /><path d="M8.6 34.2c10.4-.8 20.8-.7 31 .2" />`),
  drop: svg(`<path d="M10.4 9.8c9.3-.6 18.5-.5 27.6.2" /><path d="M24.2 14.6c.2 7.4.1 14.8-.3 22.2" /><path d="M18.4 31.4l5.6 6.4 5.7-6.3" />`),
  // Cup: a mitt curled round a small flame.
  cup: svg(`<path d="M24.3 10.6c3.6 4.5 4.9 7.9 4.2 10.9-.7 2.7-2.6 4.1-4.5 4.1-2.3 0-4.2-1.8-4.4-4.6-.2-3 1.9-6.2 4.7-10.4Z" /><path d="M9.4 22.6c.6 9.4 6.8 15.4 14.9 15.6 8.4.2 14.8-6.2 15.1-15.8" /><path d="M39.2 22.8c-1.8-2.8-4-3.6-6.2-2.4" />`),
  // Staff: draw or stow it (the staff slanting across, its hook up top, an arrow round).
  staff: svg(`<path d="M13.4 41.6 32.8 9.8" /><path d="M32.6 10c3.4-2.2 6.4-1.1 6.6 1.6.1 2.1-1.6 3.4-3.9 3.1" /><path d="M8.4 21.6c.6-5.8 3.7-10 8.6-12.3" /><path d="M13.2 7.6l3.9 1.8-1.6 4" />`),
  pause: svg(`<path d="M17.4 11.6c.3 8.4.2 16.6-.2 24.8M30.6 11.4c.4 8.5.3 16.8-.1 25" />`),
};
