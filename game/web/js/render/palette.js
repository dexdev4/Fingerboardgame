// The world's colours as one object (0xRRGGBB, as seen on screen). Everything in the stage takes
// its colour from here, and screens that sit on top of it can borrow the accents. No three.js in
// this file, so node tests and the UI can read it too.
//
// The look: a moonlit night that is blue-violet above and misty teal-grey near the ground, a
// bone-white moon with a sickly green rim to its halo, and only three warm things (pumpkin,
// candle, lantern) plus deliberate touches of that green (will-o'-wisps, lit windows, moss
// low on the stones, fireflies). The sky, the mist and the paper-cut backdrop are drawn unlit, so they show exactly
// these values; the lit props are tone mapped by the renderer and come out a little deeper.
//
// The world's lights never outshine the hero's (character bible, section 4: warm orange is kept
// for the lamps Stook relights, and his flame and pips, near-white over pilot blue, are the
// player's locator). Its candles, lanterns, carved pumpkins and windows burn low on old tallow:
// warm, but dimmer and greyer than his light (about 0.8 of full value or less, saturation under
// about 0.5, the embers deeper), and the light they throw on the cast is a tired tallow, not orange.

export const PALETTE = Object.freeze({
  // Sky from straight up down to the horizon. `horizon` is also the fog colour, so the far
  // ground, the backdrop's feet and the sky's edge melt into one another.
  sky: { zenith: 0x04041a, upper: 0x150d40, mid: 0x2a1f5c, low: 0x352f62, horizon: 0x4b615d },
  moon: { disc: 0xf4eddb, shade: 0xc7c2ab, halo: 0xaebfe6, haloTint: 0x9ed890, cloud: 0x2b2856, cloudLit: 0x98a2cf },
  stars: [0xffffff, 0xc9d4ff, 0xffe7c2, 0xcfeec8],

  fog: 0x4b615d, // = sky.horizon: a teal-grey haze, so the warm lights and the rims stand out of a darker middle distance
  mist: 0x7a9185, // drifting ground fog: a little lighter than the air behind it, the same teal-grey

  // Lights. The moon is the key (cool, from the upper back-left), the hemisphere a violet fill.
  // castKey: the cast's own key from the camera side (ui/troupe.js, dress.setKey), so their
  // palettes survive the back-lit night: near-white bone stays near-white, slate stays grey.
  light: { moon: 0xb4c4ff, sky: 0x7a7cd0, ground: 0x2c2338, lantern: 0xd6b48a, candle: 0xc89870, castKey: 0xdfe6ff },

  ground: {
    lane: 0x878070, // the trodden strip the cast walks on: dusty, a touch warm under the cold light
    field: 0x56676a, // desaturated teal-grey earth
    furrow: 0x34403f,
    verge: 0x2f3634, // the rough unploughed strip in front of the lane
    front: 0x22282a, // the earth nearest the camera, kept dark so it frames the picture
    stubble: 0x9a9673,
    straw: 0xbfa862,
    weed: 0x2b3033,
    stone: 0x727b8a,
    moss: 0x5d7a4c, // the sickly green, low on stones and graves
  },
  wood: { bark: 0x2b2431, dark: 0x2e2734, mid: 0x4b4252, pale: 0x7a7482, rope: 0x9a8a68 },
  iron: 0x14141e,
  cloth: 0x8a5632, // the scrap of the hero's old coat left on the pole
  crow: 0x0c0c14,
  bat: 0x161230, // seen against the sky and the moon, a little fogged by distance
  crowEye: 0xdfe6ff,
  pumpkin: { skin: 0xd9661d, deep: 0x7d3210, rust: 0x8c5530, pale: 0xc99a3a, ghost: 0x9aa58a, stem: 0x47552f },

  // Things that give light of their own.
  glow: {
    candle: 0xbf9c62, // old tallow: lantern panes and carved faces
    hot: 0xc8b98a, // the hottest part of a pane, still a step under the hero's flame
    ember: 0xa2603a, // the deep end of a carved face, its halo and the sparks
    lantern: 0xc2a070,
    firefly: 0xb9ea6c,
    wisp: 0x8ee8b4,
    window: 0xb59466,
    windowGreen: 0xb7df7c,
    eyes: 0xc9f27a,
  },

  // Paper-cut backdrop layers, nearest first: each one lighter and bluer than the one before.
  flats: [0x17163a, 0x1f2049, 0x292e5a, 0x334068, 0x3d5170],
  flatsMist: 0x4e6462, // what the foot of every layer fades into (the haze, a shade lighter)

  shadow: 0x0b0a16, // for blob shadows under characters on the low tier
});

/** "#rrggbb" for a palette entry (for CSS and canvas code). */
export function cssColor(hex) {
  return "#" + hex.toString(16).padStart(6, "0");
}
