// The title screen: the whole moonlit set from afar with the three of them standing in the
// line-up, each idling in its own time, while the camera drifts slowly over the field. The name
// is cut from paper (logo.js); three big buttons lead to the cast gallery, the stroll and the game
// (play, "Into the fields", the primary one).
// Android's back button closes the app from here (onBack returns false).

import { STAGE_VIEWS } from "../world/stage.js";
import { h, cut, sketch, press } from "./dom.js";
import { logo } from "./logo.js";

/** Which line-up spot each CAST index takes: Stook in the middle, Pomp left, Woolgather right. */
export const LINEUP_SLOT = [1, 0, 2];

/** How much nearer than the stage's wide view the title camera sits (m), and how much lower it aims: the three read as the stars, about a quarter of the screen's height. */
const CLOSER = 4.5, LOWER = 0.55;

/**
 * @param {object} ctx  the app context from main.js
 */
export function createTitle(ctx) {
  const { stage, troupe, director, version } = ctx;
  const meet = press(h("button", { class: "btn big", type: "button" }, "Meet the cast"), () => ctx.go("cast"));
  const stroll = press(h("button", { class: "btn big", type: "button" }, "Take a stroll"), () => ctx.go("stroll"));
  const fields = press(h("button", { class: "btn big primary", type: "button" }, "Into the fields"), () => ctx.go("play"));
  cut(meet, 11);
  cut(stroll, 23);
  cut(fields, 29);
  sketch(meet, 31);
  sketch(stroll, 47);
  sketch(fields, 53);
  const el = h(
    "section",
    { class: "screen title", "data-for": "title", "aria-label": "Title" },
    h("header", { class: "head" }, logo("The Unlit Fallows"), h("p", { class: "tagline" }, cut(h("span", {}, "Three odd souls, one long harvest night"), 5, 3))),
    h("nav", { class: "actions" }, meet, stroll, fields),
    h("p", { class: "version" }, `v${version} · The Last Field`),
  );

  const wide = STAGE_VIEWS.wide;
  const pos = { x: 0, y: 0, z: 0 }, look = { x: 0, y: 0, z: 0 };
  let t = 0;

  /** Send everyone to their line-up spot (walking unless `now`), facing the camera. */
  function lineUp(now) {
    for (const a of troupe.actors) {
      const spot = stage.spots.lineup[LINEUP_SLOT[a.index] ?? a.index];
      a.showClip = null;
      a.dimTarget = 1;
      a.cancel();
      a.control = "auto";
      if (now) a.place(spot.x, spot.z, 0);
      else a.goTo(spot.x, spot.z, { face: 0 });
    }
  }

  return {
    name: "title",
    el,
    enter(params, from) {
      t = params.driftFrom ?? t;
      // Back from a screen that dipped to black (the stroll moved everyone; play has its own stage and left them standing): at once.
      const dipped = !from || from === "stroll" || from === "play";
      lineUp(dipped);
      if (dipped) {
        aim();
        director.snap();
      }
    },
    exit() {},
    update(dt) {
      t += dt;
      aim();
    },
    onBack: () => false,
    meetButton: meet,
    strollButton: stroll,
    fieldsButton: fields,
  };

  /** The wide view, drifting: a slow figure-of-eight dolly and a gentle sway of the aim. */
  function aim(smooth = 1.1) {
    pos.x = wide.position[0] + 0.9 * Math.sin(t * 0.083);
    pos.y = wide.position[1] - 0.2 + 0.12 * Math.sin(t * 0.131 + 1.1);
    pos.z = wide.position[2] - CLOSER + 0.55 * Math.cos(t * 0.061);
    look.x = wide.target[0] + 0.35 * Math.sin(t * 0.083 - 0.7);
    look.y = wide.target[1] - LOWER + 0.06 * Math.sin(t * 0.11);
    look.z = wide.target[2];
    director.aim(pos, look, wide.fov, { smooth });
  }
}
