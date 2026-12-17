// Stock animations: ready-made poses (sitting, lying down, kneeling, ...) and loops (walk, run,
// jump, wave, ...). Tap one to preview it on the 3D character, then "Use this" makes it a take
// that opens in the editor, where it can be trimmed, tweaked with words and exported like any
// capture.

import { viewerBackground } from "./theme.js";
import { h, toast } from "./dom.js";
import { STOCK, STOCK_GROUPS, buildStock } from "../motion/stock.js";
import { createStockTake } from "../motion/take.js";
import { saveTake } from "../store/takes_db.js";
import { AVATARS, Viewer, createStudio, loadAvatar } from "../view/viewer.js";
import { getPref } from "./prefs.js";

export function renderLibrary(nav) {
  let viewer = null;
  let clip = null;
  let selected = "walk";
  let raf = 0;
  let last = 0;
  let pos = 0;

  const canvas = h("canvas");
  const viewerBox = h("div.viewer.library-viewer", {}, canvas);
  const title = h("div.lib-title");
  const desc = h("p.dim.small.lib-desc");
  const useBtn = h("button.primary", { onclick: () => use(selected) }, "Use this");
  const list = h("div.lib-list");
  const el = h("section.screen", {},
    h("div.bar", {}, h("button.icon", { onclick: () => nav.back() }, "←"), h("div.title", {}, "Stock animations")),
    viewerBox,
    h("div.lib-info", {}, h("div", {}, title, desc), useBtn),
    list);

  function select(key) {
    selected = key;
    const def = STOCK[key];
    clip = buildStock(key);
    viewer?.setClip(clip);
    pos = 0;
    title.textContent = def.label;
    desc.textContent = def.description + (def.loop ? ` Loop, ${(clip.frameCount / clip.fps).toFixed(1)} s.` : " Still pose.");
    for (const b of list.querySelectorAll(".lib-item")) b.classList.toggle("on", b.dataset.key === key);
  }

  function loop(now) {
    raf = requestAnimationFrame(loop);
    const dt = last ? (now - last) / 1000 : 0;
    last = now;
    if (!clip || !viewer) return;
    pos = (pos + dt * clip.fps) % clip.frameCount;
    viewer.setFrame(Math.floor(pos));
  }

  async function use(key) {
    useBtn.disabled = true;
    try {
      const take = createStockTake(key);
      take.thumb = await thumbnail(key);
      await saveTake(take);
      nav.replace("editor", { id: take.id });
    } catch (e) {
      console.error(e);
      toast("Couldn't create the take.");
      useBtn.disabled = false;
    }
  }

  /** A small picture of the animation's middle frame for the takes list. */
  async function thumbnail(key) {
    try {
      const c = buildStock(key);
      const avatar = getPref("avatar", "mannequin");
      await loadAvatar(avatar).catch(() => {});
      const studio = createStudio(c, { width: 128, height: 128, view: "three", avatar, background: viewerBackground() });
      studio.renderFrame(Math.floor(c.frameCount * 0.3));
      const url = studio.canvas.toDataURL("image/jpeg", 0.8);
      studio.dispose();
      return url;
    } catch (e) {
      console.error(e);
      return null;
    }
  }

  for (const group of STOCK_GROUPS) {
    const items = Object.entries(STOCK).filter(([, d]) => d.group === group);
    list.append(h("h2", {}, group === "Poses" ? "Poses (still)" : "Moves (loops)"),
      h("div.lib-grid", {}, ...items.map(([key, d]) => h("button.lib-item", { type: "button", "data-key": key, onclick: () => select(key) },
        h("b", {}, d.label), h("small.dim", {}, d.description)))));
  }

  return {
    el,
    onShow() {
      if (!viewer) {
        let avatar = getPref("avatar", "mannequin");
        if (!AVATARS[avatar]) avatar = "mannequin";
        viewer = new Viewer(canvas, { avatar, background: viewerBackground() });
        select(selected);
      }
      cancelAnimationFrame(raf);
      last = 0;
      raf = requestAnimationFrame(loop);
    },
    onHide() {
      cancelAnimationFrame(raf);
    },
    destroy() {
      cancelAnimationFrame(raf);
      viewer?.dispose();
      viewer = null;
    },
  };
}
