// The game's name as hand-cut paper letters: every glyph is a polygon drawn here (no font), tall
// and thin, set slightly askew like letters snipped from card and pinned up one by one. A dark
// card shadow sits behind each letter, a faint lantern glow behind the lot, a few stitched
// tears across them, and a small crow with a sickly green eye on the last T.
//
//   title.append(logo("The Unlit Fallows"))   → an <svg class="logo" role="img"> (aria-label = the text)
// A short leading word ("The") is set small above the start of the name, like a tag pinned on.
// Only the letters A E F H I L N O R S T U V W exist; any other character is a gap.

import { seeded } from "./dom.js";

/** Glyphs on a 100-unit-tall box (y down): [advance width, outline, ...holes] as x,y pairs. */
const GLYPHS = {
  H: [36, [1, 3, 12, 0, 12.6, 41, 23.4, 40.2, 23, 2.4, 35, 4.6, 33.6, 100, 22.4, 97.6, 23, 54.6, 12.8, 55.8, 13.6, 98.8, 2.2, 96.4]],
  O: [40, [20, 0, 31, 5, 38, 19, 40, 45, 38, 74, 31, 93, 19, 100, 8, 94, 2, 77, 0, 48, 2, 21, 9, 5],
    [20.5, 15, 25.5, 22, 27.2, 46, 25.4, 72, 19.5, 85.5, 14.2, 77, 12.4, 50, 14, 24]],
  L: [34, [1, 2, 13.5, 0, 13, 83, 31, 81.5, 34, 99, 0, 100]],
  W: [52, [0, 1, 11, 0, 15, 68, 21.5, 32, 30, 32.5, 36, 70, 40, 2, 52, 4, 43, 100, 31.5, 98, 26, 57, 20.5, 99, 9, 100]],
  A: [42, [0, 100, 15, 0, 27, 1, 42, 98, 29.5, 100, 26.5, 74, 15, 75, 12, 99], [17.2, 61, 24.6, 60, 21, 29]],
  R: [38, [0, 1, 22, 0, 34, 9, 36, 34, 27, 46, 38, 99, 25.5, 100, 16.5, 53, 13, 53, 13.5, 99, 1, 100], [13, 13, 21.5, 12.5, 23.5, 33, 13, 40]],
  V: [40, [0, 0, 12, 2, 20, 78, 28, 1, 40, 3, 25, 100, 14, 99]],
  E: [34, [0, 2, 33, 0, 31, 13.5, 13, 14.5, 13.5, 42, 28, 41, 29, 55, 13.5, 56, 14, 85, 34, 84, 33, 100, 1, 98]],
  S: [37, [35, 1, 34, 15, 14, 16, 13, 38, 34, 44, 37, 90, 30, 100, 0, 99, 1, 85, 22, 86, 23, 58, 2, 54, 0, 12, 8, 0]],
  T: [42, [0, 0, 42, 3, 40.5, 17, 27, 16, 26, 100, 13.5, 98, 15, 15, 1, 16]],
  U: [38, [0, 1, 12.5, 0, 13, 76, 15.5, 85.5, 20.5, 88, 25, 83, 26, 2, 38, 3.5, 37, 80, 33, 94, 24, 100, 13, 99.5, 4, 93, 0.5, 80]],
  N: [40, [0, 2, 11, 0, 27.5, 58, 27.5, 1, 40, 3, 38, 100, 27.5, 98, 13, 36, 13.5, 99, 1, 100]],
  I: [16, [0, 1, 13.5, 0, 12.5, 51, 15, 99, 1.5, 100, 2.5, 47]],
  F: [33, [0, 2, 33, 0, 31, 13.5, 13, 14.5, 13.5, 42, 27, 40.5, 28.5, 55, 13.5, 56, 14, 99, 1, 100]],
};

/** Torn-and-stitched seams: [glyph index in the text, x0, y0, x1, y1] in glyph units. */
const SEAMS = { O: [4, 58, 37, 52], R: [20, 68, 33, 76], V: [6, 30, 19, 27], F: [2, 46, 25, 50], N: [2, 72, 38, 64] };

/** The crow on the last letter's top right: a silhouette 30 × 22 units, feet at y = 22. */
const CROW =
  "M2 7.4 7.4 5.8C9.2 2.3 13.6 1.2 16.4 3.6 19.2 5.8 20.2 8.6 21.4 10.8L30.4 13.2 28.4 15.4 30 17.6 21.2 15.6C19.4 18.2 15.6 19.2 12.4 18.6L12 22H10.8L11.1 18.5 9.6 18.3 9.4 22H8.2L8.5 17.7C5.8 16.2 5 12.1 7.2 8.9Z";

const pts = (list) => {
  let d = "";
  for (let i = 0; i < list.length; i += 2) d += `${i ? "L" : "M"}${list[i]} ${list[i + 1]}`;
  return d + "Z";
};

/**
 * Lay out one line of glyphs from x = 0, baseline y = 100 (glyph units).
 * @returns {{ letters: string, shadows: string, seams: string, crow: string, width: number, minY: number, maxY: number }}
 */
function line(text, r, { crow: perch = false, seamsUsed = new Set() } = {}) {
  const gap = 3.2, space = 20;
  let x = 0, letters = "", shadows = "", seams = "", minY = -8, maxY = 108, crow = "";
  const chars = [...text.toUpperCase()];
  chars.forEach((ch, i) => {
    const g = GLYPHS[ch];
    if (!g) {
      x += space;
      return;
    }
    const [w, outline, ...holes] = g;
    const first = i === 0 || chars[i - 1] === " ";
    const sy = (first ? 1.13 : 1) * (0.96 + r() * 0.08); // the first letter of a word stands taller
    const sx = 0.97 + r() * 0.06;
    const rot = (r() - 0.5) * 7.5;
    const dy = (r() - 0.5) * 7 - (sy - 1) * 100; // tall letters grow upward from the baseline
    const tf = `translate(${(x + (w * sx) / 2).toFixed(1)} ${(50 + dy).toFixed(1)}) rotate(${rot.toFixed(2)}) scale(${sx.toFixed(3)} ${sy.toFixed(3)}) translate(${-w / 2} -50)`;
    const d = pts(outline) + holes.map(pts).join("");
    shadows += `<path transform="${tf}" d="${d}" />`;
    letters += `<path transform="${tf}" d="${d}" />`;
    const seam = SEAMS[ch];
    if (seam && !seamsUsed.has(ch)) {
      // A tear across the letter (a zigzag in the card's dark) with stitches over it.
      seamsUsed.add(ch);
      const [x0, y0, x1, y1] = seam;
      let tear = `M${x0} ${y0}`;
      const n = 5;
      for (let k = 1; k <= n; k++) tear += `L${(x0 + ((x1 - x0) * k) / n).toFixed(1)} ${(y0 + ((y1 - y0) * k) / n + (k % 2 ? 1.6 : -1.4)).toFixed(1)}`;
      let stitches = "";
      for (let k = 1; k < 4; k++) {
        const t = k / 4, sx0 = x0 + (x1 - x0) * t, sy0 = y0 + (y1 - y0) * t;
        stitches += `M${(sx0 - 1.6).toFixed(1)} ${(sy0 - 4.2).toFixed(1)}L${(sx0 + 1.4).toFixed(1)} ${(sy0 + 4.4).toFixed(1)}`;
      }
      seams += `<g data-ch="${ch}" transform="${tf}"><path class="tear" d="${tear}" /><path class="stitch" d="${stitches}" /></g>`;
    }
    if (perch && i === chars.length - 1) {
      // The crow perches on the right end of the last letter's top.
      crow = `<g transform="${tf}"><g transform="translate(${w - 22} -21.4)"><path class="crow" d="${CROW}" /><circle class="crow-eye" cx="10.6" cy="6" r="1.15" /></g></g>`;
      minY = Math.min(minY, dy - 34);
    }
    minY = Math.min(minY, dy - (sy - 1) * 100 - 6);
    maxY = Math.max(maxY, 100 + dy + 6);
    x += w * sx + gap;
  });
  return { letters, shadows, seams, crow, width: Math.max(0, x - gap), minY, maxY };
}

/**
 * Build the logo.
 * @param {string} text   e.g. "The Unlit Fallows"
 * @param {{ seed?: number }} [options]
 * @returns {SVGSVGElement}
 */
export function logo(text, { seed = 7 } = {}) {
  const r = seeded(seed);
  const words = text.trim().split(/\s+/);
  const lead = words.length > 1 && words[0].length <= 3 ? words.shift() : null;
  const seamsUsed = new Set();
  const main = line(words.join(" "), r, { crow: true, seamsUsed });
  let { letters, shadows, seams, minY, maxY } = main;
  const crow = main.crow;
  if (lead) {
    // The small word: 40% size, tilted a little, its baseline just above the first capital's
    // shoulder and its start tucked in from the name's left edge.
    const small = line(lead, r, { seamsUsed: new Set(Object.keys(SEAMS)) });
    const k = 0.4, x0 = 4, y0 = -20 - 100 * k;
    const tf = `translate(${x0} ${y0}) rotate(-5) scale(${k})`;
    letters += `<g transform="${tf}">${small.letters}</g>`;
    shadows += `<g transform="${tf}">${small.shadows}</g>`;
    minY = Math.min(minY, y0 + small.minY * k - 4);
  }
  const width = main.width;
  const vb = `-8 ${minY.toFixed(1)} ${(width + 16).toFixed(1)} ${(maxY - minY).toFixed(1)}`;
  const svg = new DOMParser().parseFromString(
    `<svg xmlns="http://www.w3.org/2000/svg" class="logo" viewBox="${vb}" role="img" aria-label="${text}">
      <defs>
        <linearGradient id="hh-card" x1="0" y1="0" x2="0.18" y2="1">
          <stop offset="0" style="stop-color: var(--logo-top)" />
          <stop offset="0.55" style="stop-color: var(--logo-mid)" />
          <stop offset="1" style="stop-color: var(--logo-low)" />
        </linearGradient>
        <filter id="hh-rough" x="-5%" y="-5%" width="110%" height="110%">
          <feTurbulence type="fractalNoise" baseFrequency="0.09" numOctaves="2" seed="11" result="n" />
          <feDisplacementMap in="SourceGraphic" in2="n" scale="2.6" xChannelSelector="R" yChannelSelector="G" />
        </filter>
      </defs>
      <g class="logo-shadow" transform="translate(3.2 4.4)">${shadows}</g>
      <g class="logo-letters" filter="url(#hh-rough)" fill="url(#hh-card)">${letters}</g>
      <g class="logo-seams">${seams}</g>
      ${crow}
    </svg>`,
    "image/svg+xml",
  ).documentElement;
  return document.importNode(svg, true);
}
