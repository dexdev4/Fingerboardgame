// Appearance: a monochrome palette (whites, greys and blacks) in a light and a dark version.
// The choice ("system", "light" or "dark") is a per-device pref; "system" follows the phone.
// The Android shell is told too, so the status and navigation bars match.

import { getPref, setPref } from "./prefs.js";

export const THEMES = [["system", "System"], ["light", "Light"], ["dark", "Dark"]];
const BARS = { light: "#f5f5f5", dark: "#0a0a0a" };

const media = typeof matchMedia === "function" ? matchMedia("(prefers-color-scheme: light)") : null;

export function themeChoice() {
  return getPref("theme", "system");
}

/** "light" or "dark": what is showing now. */
export function currentTheme() {
  const c = themeChoice();
  return c === "light" || c === "dark" ? c : media?.matches ? "light" : "dark";
}

/** The 3D viewer background that goes with the theme. */
export function viewerBackground() {
  return currentTheme() === "light" ? "light" : "dark";
}

export function applyTheme() {
  const t = currentTheme();
  document.documentElement.dataset.theme = t;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", BARS[t]);
  try {
    window.AndroidBridge?.setTheme?.(t === "light");
  } catch {
    // Older shell without setTheme: the bars keep their colour.
  }
}

export function setTheme(choice) {
  setPref("theme", choice);
  applyTheme();
}

media?.addEventListener?.("change", () => themeChoice() === "system" && applyTheme());
