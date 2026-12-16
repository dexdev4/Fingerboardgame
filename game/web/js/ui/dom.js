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
};
