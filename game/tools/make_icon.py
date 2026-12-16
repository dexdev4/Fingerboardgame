"""Draws the game's launcher icon (game/android/res/mipmap-*/ic_launcher.png): the hero's skull
under his flat straw hat, mismatched sockets with ember pips, on a night sky with a low moon.
Self-made with Pillow, so it is licence-clean.

    python3 game/tools/make_icon.py
"""

import math
from pathlib import Path

from PIL import Image, ImageDraw, ImageFilter

S = 1024                       # drawn at this size, then scaled down
ROOT = Path(__file__).resolve().parents[1]
SIZES = {"mdpi": 48, "hdpi": 72, "xhdpi": 96, "xxhdpi": 144, "xxxhdpi": 192}


def hexc(h, a=255):
    h = h.lstrip("#")
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4)) + (a,)


def chaikin(pts, n=3):
    for _ in range(n):
        out = []
        for i in range(len(pts)):
            a, b = pts[i], pts[(i + 1) % len(pts)]
            out += [(0.75 * a[0] + 0.25 * b[0], 0.75 * a[1] + 0.25 * b[1]), (0.25 * a[0] + 0.75 * b[0], 0.25 * a[1] + 0.75 * b[1])]
        pts = out
    return pts


def P(x, y):
    return (x * S, y * S)


def rotate(pts, c, deg):
    a = math.radians(deg)
    ca, sa = math.cos(a), math.sin(a)
    return [(c[0] + (x - c[0]) * ca - (y - c[1]) * sa, c[1] + (x - c[0]) * sa + (y - c[1]) * ca) for x, y in pts]


def main():
    img = Image.new("RGBA", (S, S))
    d = ImageDraw.Draw(img)
    top, bot = hexc("#2a2246"), hexc("#120f20")
    for y in range(S):
        t = y / S
        d.line([(0, y), (S, y)], fill=tuple(int(top[k] * (1 - t) + bot[k] * t) for k in range(3)) + (255,))

    # Moon with a soft halo, low on the right.
    glow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    ImageDraw.Draw(glow).ellipse([P(0.52, 0.08), P(1.02, 0.58)], fill=hexc("#8fa3ff", 90))
    img.alpha_composite(glow.filter(ImageFilter.GaussianBlur(S * 0.05)))
    d.ellipse([P(0.60, 0.14), P(0.94, 0.48)], fill=hexc("#e6dfc4"))
    d.ellipse([P(0.70, 0.22), P(0.76, 0.28)], fill=hexc("#d3cbaf"))
    d.ellipse([P(0.80, 0.33), P(0.88, 0.41)], fill=hexc("#d3cbaf"))

    # Skull: a coffin-lid shape, widest at the cheekbones; a borrowed jaw with an underbite below.
    c = P(0.47, 0.60)
    skull = [P(0.33, 0.31), P(0.61, 0.31), P(0.69, 0.50), P(0.63, 0.68), P(0.33, 0.68), P(0.26, 0.50)]
    skull = rotate(chaikin(skull, 2), c, -6)
    jaw = rotate(chaikin([P(0.32, 0.735), P(0.65, 0.735), P(0.63, 0.86), P(0.35, 0.87)], 2), c, -4)
    shadow = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    sd = ImageDraw.Draw(shadow)
    sd.polygon([(x + S * 0.02, y + S * 0.025) for x, y in skull], fill=(0, 0, 0, 150))
    sd.polygon([(x + S * 0.02, y + S * 0.025) for x, y in jaw], fill=(0, 0, 0, 150))
    img.alpha_composite(shadow.filter(ImageFilter.GaussianBlur(S * 0.02)))
    d.polygon(rotate([P(0.34, 0.66), P(0.62, 0.66), P(0.62, 0.75), P(0.34, 0.75)], c, -5), fill=hexc("#0e0b0a"))   # the mouth
    d.polygon(skull, fill=hexc("#d8cdaf"))
    d.polygon(jaw, fill=hexc("#c2b48e"))
    # Blocky upper teeth (one missing, a seed-corn kernel wedged in its place), lower teeth on the jaw.
    for k in range(6):
        x = 0.355 + k * 0.044
        col = hexc("#d9982b") if k == 1 else hexc("#d8cdaf")
        d.polygon(rotate([P(x, 0.665), P(x + 0.036, 0.665), P(x + 0.034, 0.715), P(x + 0.002, 0.715)], c, -5), fill=col)
    for k in range(5):
        x = 0.36 + k * 0.054
        h = 0.05 if k in (0, 4) else 0.035
        d.polygon(rotate([P(x, 0.74 - h), P(x + 0.044, 0.74 - h), P(x + 0.044, 0.745), P(x, 0.745)], c, -4), fill=hexc("#c2b48e"))
    # Twine bows at the jaw angles.
    for side in (0.315, 0.655):
        b = rotate([P(side, 0.73)], c, -5)[0]
        d.ellipse([b[0] - S * 0.022, b[1] - S * 0.014, b[0], b[1] + S * 0.014], fill=hexc("#a08c5f"))
        d.ellipse([b[0], b[1] - S * 0.014, b[0] + S * 0.022, b[1] + S * 0.014], fill=hexc("#a08c5f"))
    # Sockets: the right one (viewer's left) a big circle, the left a smaller teardrop set lower.
    r = rotate([P(0.395, 0.50)], c, -6)[0]
    d.ellipse([r[0] - S * 0.075, r[1] - S * 0.075, r[0] + S * 0.075, r[1] + S * 0.075], fill=hexc("#0e0b0a"))
    lc = rotate([P(0.565, 0.525)], c, -6)[0]
    drop = [(lc[0] + S * 0.058 * math.cos(a), lc[1] + S * 0.05 * math.sin(a) - (S * 0.03 * max(0, -math.sin(a)) ** 3)) for a in
            [i * math.pi / 24 for i in range(48)]]
    d.polygon(drop, fill=hexc("#0e0b0a"))
    d.polygon(rotate([P(0.465, 0.59), P(0.50, 0.59), P(0.485, 0.645)], c, -6), fill=hexc("#0e0b0a"))   # nose
    # Ember pips with a glow.
    em = Image.new("RGBA", (S, S), (0, 0, 0, 0))
    e = ImageDraw.Draw(em)
    for (x, y), rad in (((r[0], r[1] + S * 0.01), 0.03), ((lc[0], lc[1] + S * 0.008), 0.024)):
        e.ellipse([x - S * rad * 2, y - S * rad * 2, x + S * rad * 2, y + S * rad * 2], fill=hexc("#ff9a2e", 120))
    img.alpha_composite(em.filter(ImageFilter.GaussianBlur(S * 0.025)))
    for (x, y), rad in (((r[0], r[1] + S * 0.01), 0.026), ((lc[0], lc[1] + S * 0.008), 0.02)):
        d.ellipse([x - S * rad, y - S * rad, x + S * rad, y + S * rad], fill=hexc("#ffb13b"))
        d.ellipse([x - S * rad * 0.45, y - S * rad * 0.45, x + S * rad * 0.45, y + S * rad * 0.45], fill=hexc("#ffe9a8"))

    # Flat coiled-straw hat, tipped back: a wide thin brim and a low dented crown, sitting on the skull.
    H = lambda x, y: P(x, y + 0.045)
    hc = H(0.47, 0.335)
    brim = rotate([(hc[0] + S * 0.36 * math.cos(a), hc[1] + S * 0.07 * math.sin(a)) for a in [i * math.pi / 40 for i in range(80)]], hc, -9)
    d.polygon(brim, fill=hexc("#c9a44c"))
    for k, rad in enumerate((0.30, 0.24, 0.18)):
        ring = rotate([(hc[0] + S * rad * math.cos(a), hc[1] + S * rad * 0.2 * math.sin(a)) for a in [i * math.pi / 40 for i in range(81)]], hc, -9)
        d.line(ring, fill=hexc("#86651f"), width=int(S * 0.006))
    crown = rotate(chaikin([H(0.38, 0.335), H(0.395, 0.26), H(0.47, 0.245), H(0.545, 0.265), H(0.56, 0.335)], 2), hc, -9)
    d.polygon(crown, fill=hexc("#b8933f"))
    d.line(rotate([H(0.383, 0.315), H(0.557, 0.315)], hc, -9), fill=hexc("#cdc4ac"), width=int(S * 0.032))   # ticking band
    d.line(rotate([H(0.383, 0.31), H(0.557, 0.31)], hc, -9), fill=hexc("#2f3b55"), width=int(S * 0.012))
    # Straw fringe under the brim.
    for k in range(9):
        x = 0.16 + k * 0.08
        d.line(rotate([H(x, 0.365), H(x + 0.01 * (k % 3 - 1), 0.40 + 0.012 * (k % 2))], hc, -9), fill=hexc("#c9a44c"), width=int(S * 0.012))

    for name, px in SIZES.items():
        out = ROOT / "android" / "res" / f"mipmap-{name}"
        out.mkdir(parents=True, exist_ok=True)
        img.convert("RGB").resize((px, px), Image.LANCZOS).save(out / "ic_launcher.png", optimize=True)
    img.convert("RGB").resize((512, 512), Image.LANCZOS).save(ROOT / "android" / "icon-512.png", optimize=True)
    print("icons written")


if __name__ == "__main__":
    main()
