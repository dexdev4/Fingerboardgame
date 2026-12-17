// PocketMocap app shell: a stack of screens (home → record/process → editor → export) with
// back navigation (the Android back button calls window.pocketmocap.onBack()).

import { renderHome } from "./ui/home.js";
import { renderRecord } from "./ui/record.js";
import { renderProcess } from "./ui/process.js";
import { renderEditor } from "./ui/editor.js";
import { renderExport } from "./ui/export.js";
import { renderLibrary } from "./ui/library.js";
import { renderAbout } from "./ui/about.js";
import { applyTheme } from "./ui/theme.js";

applyTheme();

const SCREENS = { home: renderHome, record: renderRecord, process: renderProcess, editor: renderEditor, export: renderExport, library: renderLibrary, about: renderAbout };
const root = document.getElementById("app");
const stack = []; // [{ name, params, view }]

function mount(entry) {
  root.replaceChildren(entry.view.el);
  entry.view.onShow?.();
}

const nav = {
  /** Open a screen on top of the current one. */
  go(name, params = {}) {
    stack.at(-1)?.view.onHide?.();
    const entry = { name, params, view: SCREENS[name](nav, params) };
    stack.push(entry);
    mount(entry);
  },
  /** Replace the current screen. */
  replace(name, params = {}) {
    const old = stack.pop();
    old?.view.destroy?.();
    nav.go(name, params);
  },
  /** Back to the previous screen. Returns false when already at the first screen. */
  back() {
    const top = stack.at(-1);
    if (top?.view.onBack && top.view.onBack() === true) return true; // screen handled it
    if (stack.length <= 1) return false;
    stack.pop().view.destroy?.();
    const prev = stack.at(-1);
    prev.view.refresh?.();
    mount(prev);
    return true;
  },
  /** Back to the home screen, closing everything above it. */
  home() {
    while (stack.length > 1) stack.pop().view.destroy?.();
    stack[0].view.refresh?.();
    mount(stack[0]);
  },
};

window.pocketmocap = { onBack: () => nav.back(), nav };
nav.go("home");
