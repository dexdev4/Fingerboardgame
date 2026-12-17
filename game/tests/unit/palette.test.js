// The world's colours (render/palette.js) against the character bible's rule that the hero's
// light wins (section 4): the world's own lights (lanterns, candles, carved pumpkins, lit windows
// and the lamp light they throw) burn lower and greyer than Stook's flame (#FFF3D6) and pips
// (#FFE9B8), which are near-white at full value.

import assert from "node:assert/strict";
import { test } from "node:test";
import { PALETTE } from "../../web/js/render/palette.js";

/** Value (max channel) and chroma (max − min) of 0xRRGGBB, 0..1. */
function vc(hex) {
  const c = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255].map((x) => x / 255);
  return { value: Math.max(...c), chroma: Math.max(...c) - Math.min(...c) };
}

test("palette: the world's warm lights stay under the hero's flame", () => {
  const flame = vc(0xfff3d6), pips = vc(0xffe9b8);
  const world = {
    "light.lantern": PALETTE.light.lantern,
    "light.candle": PALETTE.light.candle,
    "glow.candle": PALETTE.glow.candle,
    "glow.hot": PALETTE.glow.hot,
    "glow.ember": PALETTE.glow.ember,
    "glow.lantern": PALETTE.glow.lantern,
    "glow.window": PALETTE.glow.window,
  };
  for (const [name, hex] of Object.entries(world)) {
    const { value, chroma } = vc(hex);
    assert.ok(value <= 0.85 && value < Math.min(flame.value, pips.value) - 0.1, `${name} is dimmer than the hero's light (value ${value.toFixed(2)})`);
    assert.ok(chroma <= 0.42, `${name} is a greyed tallow, not a saturated orange (chroma ${chroma.toFixed(2)})`);
  }
});
