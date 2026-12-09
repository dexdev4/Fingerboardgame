// Home: record a new video, import one, or open a saved take.

import { h, fmtDate, toast, segmented, LOGO, TRASH } from "./dom.js";
import { THEMES, setTheme, themeChoice } from "./theme.js";
import { deleteTake, listTakes } from "../store/takes_db.js";
import { formatSeconds } from "../motion/take.js";

export function renderHome(nav) {
  const file = h("input", { type: "file", accept: "video/*", style: { display: "none" }, onchange: () => {
    const f = file.files[0];
    file.value = "";
    if (f) nav.go("process", { blob: f, name: f.name.replace(/\.[^.]+$/, "") || "Imported video" });
  } });
  const list = h("div");
  const el = h("section.screen",
    {},
    h("div.scroll", {},
      h("div.hero", {},
        h("div.logo", { innerHTML: LOGO }),
        h("h1", {}, "PocketMocap"),
        h("p.dim", {}, "Turn a video of someone moving into an animation for Unreal, Unity, Blender or your next post.")),
      h("div.row", { style: { margin: "18px 0 6px" } },
        h("button.primary.big", { onclick: () => nav.go("record"), "aria-label": "● Record" }, h("span.rec-dot"), "Record"),
        h("button.secondary.big", { onclick: () => file.click() }, "Import video")),
      h("button.secondary.big.stock-btn", { onclick: () => nav.go("library") }, "Stock animations",
        h("small.dim", {}, "Sit, lie down, walk, run, jump, wave and more: ready to use, no video needed")),
      file,
      h("h2", {}, "Your takes"),
      list,
      h("details.card", {},
        h("summary", {}, "Tips for a clean capture"),
        h("ul.tips.dim.small", {},
          h("li", {}, "Get the whole body in the frame, head to feet, the whole time."),
          h("li", {}, "Keep the camera still (prop it up or use a tripod)."),
          h("li", {}, "Good, even light; a plain background helps."),
          h("li", {}, "Fitted clothes show the joints better than baggy ones."),
          h("li", {}, "One person in view. Start and end standing still for a moment."),
          h("li", {}, "Side-on or front-on both work; avoid hiding limbs behind the body."))),
      h("div.appearance", {}, h("label.field", {}, "Appearance"), segmented(THEMES, themeChoice(), setTheme)),
      h("button.link.about-link", { onclick: () => nav.go("about") }, "About & licences")));

  async function refresh() {
    let takes = [];
    try {
      takes = await listTakes();
    } catch (e) {
      console.error(e);
    }
    if (!takes.length) {
      list.replaceChildren(h("p.dim.small", {}, "No takes yet. Record a video, import one, or start from a stock animation."));
      return;
    }
    list.replaceChildren(...takes.map((t) => h("div.card.take", { onclick: () => nav.go("editor", { id: t.id }) },
      t.thumb ? h("img", { src: t.thumb, alt: "" }) : h("img", { alt: "" }),
      h("div.info", {},
        h("div.name", {}, t.name),
        h("div.dim.small", {}, `${formatSeconds((t.frameCount || 0) / t.fps)} · ${t.people > 1 ? `${t.people} people · ` : ""}${t.fps} fps · ${fmtDate(t.created)}`)),
      h("button.icon.danger", { title: "Delete", onclick: async (e) => {
        e.stopPropagation();
        if (!confirm(`Delete "${t.name}"?`)) return;
        await deleteTake(t.id);
        toast("Take deleted");
        refresh();
      }, innerHTML: TRASH }))));
  }
  refresh();
  return { el, refresh };
}
