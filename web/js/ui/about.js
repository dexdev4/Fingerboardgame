// About & licences: who made what in the app, and the full licence texts of the third-party
// software and models it ships with (three.js, MediaPipe and its pose models, the Quaternius
// characters). Licence texts live in web/licenses/.

import { h, LOGO } from "./dom.js";

export const APP_VERSION = "1.0";

const NOTICES = [
  {
    name: "three.js",
    what: "3D preview and video rendering",
    licence: "MIT License",
    copyright: "Copyright © 2010-2026 three.js authors",
    file: "three.js-MIT.txt",
    url: "https://threejs.org",
  },
  {
    name: "MediaPipe Tasks Vision and the Pose Landmarker models",
    what: "On-device body tracking",
    licence: "Apache License 2.0",
    copyright: "Copyright © Google LLC",
    file: "Apache-2.0.txt",
    url: "https://developers.google.com/mediapipe",
  },
  {
    name: "Universal Base Characters and Modular Character Outfits – Fantasy, by Quaternius",
    what: "Bodies and outfits of the Human, Cat and Dog preview characters (re-rigged for PocketMocap; the cat and dog heads and tails are made for PocketMocap)",
    licence: "CC0 1.0 Universal (public domain)",
    copyright: "Quaternius, quaternius.com",
    file: "CC0-1.0.txt",
    url: "https://quaternius.com",
  },
];

export function renderAbout(nav) {
  const licence = (n) => {
    const pre = h("pre.licence-text", {}, "Loading…");
    const d = h("details.card", { ontoggle: async () => {
      if (!d.open || pre.dataset.loaded) return;
      try {
        const res = await fetch(new URL(`../../licenses/${n.file}`, import.meta.url));
        pre.textContent = await res.text();
        pre.dataset.loaded = "1";
      } catch {
        pre.textContent = `See ${n.url}`;
      }
    } },
    h("summary", {}, h("b", {}, n.name), h("div.dim.small", {}, `${n.what}. ${n.licence}. ${n.copyright}.`)),
    pre);
    return d;
  };
  const el = h("section.screen", {},
    h("div.bar", {}, h("button.icon", { onclick: () => nav.back() }, "←"), h("div.title", {}, "About & licences")),
    h("div.scroll", {},
      h("div.hero", {}, h("div.logo", { innerHTML: LOGO }), h("h1", {}, "PocketMocap"), h("p.dim", {}, `Version ${APP_VERSION}`)),
      h("p.dim.small", {}, "Body tracking runs entirely on your phone: your videos are never uploaded."),
      h("h2", {}, "Made for PocketMocap"),
      h("p.dim.small", {}, "The mannequin, the skeleton character, the cat and dog heads, the stock animations and the motion solver are original to PocketMocap."),
      h("h2", {}, "Third-party software and assets"),
      h("p.dim.small", {}, "Tap one to read its licence."),
      ...NOTICES.map(licence)));
  return { el };
}
