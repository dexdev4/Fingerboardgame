"""Shared kit for the Unburied, the valley's unburied dead (placeholder enemies; the design is in
the combat design notes, section 8, and the build contract, section 3.1). Every one of them is a
sculpt on the shared 22-bone rig plus a Jaw (and at most one cloth spring), in three material
slots (body, gloss, glow), within 7,500 triangles, with a blob shadow.

What lives here:
- `undead_rig(...)`: the 22-bone rig from a few proportions (crown height, shoulder and hip
  spacing, arm and leg lengths, how far the head juts forward).
- Grave skin and the world's colour rules: `grave()` (mottled clay with lividity), `mould_w()`
  (bile-green mould blotches), `hem_dirt()`.
- The face: `add_head()` (a gaunt skull under clay skin: brow, sunken cheeks, sockets, a rotted
  nose notch, the upper teeth, a dark palate), `add_jaw()` (the lower jaw as a bowl on the Jaw
  bone, dark inside, a ragged row of teeth), `add_pip()` (an eye pip on a glow channel, corpse
  violet at low gain: the right one bigger).
- Limbs and cloth: `limb()`, `hand_paddle()`, `fist()`, `bare_foot()`, `oval_body()` (a torso or
  a smock with an elliptical section and a ragged hem).
- `fit_budget(ch, target)`: decimates the field pieces to fit a triangle budget.
- `unburied_info(...)`: the info fields every one of them carries (jaw, alertEyes, anchors
  are added by the caller, blob shadow, the palette table the tests check).

World colour rules (checked by game/tests/unit/enemies.test.js): no warm orange (no hue in
15-45 degrees with saturation over 0.5), linen at value 0.65 or less, nothing near-white (they
never put a pale shape against a black hole: that contrast is the hero's), bile green (#8FA33A)
for mould, corpse violet (#8F78C8) for the eye pips, never white or pale blue.

Space: metres, Y up, the figure faces +Z, its left is +X. Positions are in the sculpting space
(the A-pose; only the arms differ from the T-pose rest).
"""

import numpy as np

from sculpt import (Rig, capsule, chain, ell, hexcol, mix, noise3, normalize, ragged, rot, sd_round_cone, smax, smin,
                    smoothstep, sphere)

V = lambda *a: np.array(a, float)  # noqa: E731

# ---- the world's colours for the Unburied --------------------------------------------------------
CORPSE_VIOLET = "#8F78C8"          # the eye pips (full alert); lower rows of ALERT_COLOURS at rest
MOULD = hexcol("#8FA33A")          # bile green: mould and hazards
HOLE = hexcol("#16140F")           # sockets, the mouth, the nose notch (never next to anything pale)
TOOTH = hexcol("#7E7A66")          # muted, a step under the linen: no pale tooth on a black mouth
GUM = hexcol("#3A3530")

# alertEyes (contract 3.1): unaware, suspicious, searching, hunting.
ALERT_COLOURS = ["#3d3560", "#5d4f93", "#7a68b4", "#8F78C8"]
ALERT_GAINS = [0.25, 0.4, 0.6, 0.8]


# ---- the rig --------------------------------------------------------------------------------------


def undead_rig(height, shoulder, hip, arm, leg, stoop=0.0, head=0.22, neck=0.10, spine=(0.16, 0.25, 0.25), shoulder_y=0.6,
               toe=0.14, extras=(), arm_out=40, tips=None):
    """The 22-bone rig for one of the Unburied, from its proportions (T-pose rest, metres).
      height      the crown (top of the skull)
      shoulder    the arm joints' spacing (joint to joint); hip: the hip joints' spacing
      arm         (upper arm, forearm, hand) lengths; leg: (thigh, shin, ankle height)
      stoop       how far forward of the spine the head joint sits (the neck takes 40% of it)
      head        the crown above the head joint (the skull base); neck: the head joint above the
                  neck joint
      spine       the Spine, Spine1 and Spine2 offsets as parts of hips → neck (the rest is the
                  neck bone's own offset above Spine2)
      shoulder_y  the arm joints' height above Spine2, as a part of Spine2 → neck
      toe         ankle to the toe joint, forward
      extras      [(name, parent, offset, tip offset)]: the Jaw and at most one cloth spring
      arm_out     the sculpting A-pose: the arms' angle out from hanging
    Leg bones point straight down and arm bones straight out (the T-pose)."""
    thigh, shin, ank = leg
    hips = ank + shin + thigh + 0.03
    hj = height - head
    nk = hj - neck
    torso = nk - hips
    s0, s1, s2 = (f * torso for f in spine)
    n_off = torso - s0 - s1 - s2
    off = {"Hips": [0, hips, 0], "Spine": [0, s0, 0], "Spine1": [0, s1, 0], "Spine2": [0, s2, 0],
           "Neck": [0, n_off, stoop * 0.4], "Head": [0, neck, stoop * 0.6]}
    for s, sx in (("Left", 1), ("Right", -1)):
        off.update({
            s + "Shoulder": [0.035 * sx, shoulder_y * n_off, -0.02], s + "Arm": [(shoulder / 2 - 0.035) * sx, 0, 0],
            s + "ForeArm": [arm[0] * sx, 0, 0], s + "Hand": [arm[1] * sx, 0, 0],
            s + "UpLeg": [hip / 2 * sx, -0.03, 0], s + "Leg": [0, -thigh, 0], s + "Foot": [0, -shin, 0],
            s + "ToeBase": [0, -ank * 0.6, toe],
        })
    t = {"LeftHand": [arm[2], 0, 0], "RightHand": [-arm[2], 0, 0], "LeftToeBase": [0, 0, 0.07], "RightToeBase": [0, 0, 0.07],
         "Head": [0, head * 0.8, 0.02]}
    t.update(tips or {})
    return Rig(off, extras=extras, tips=t, arm_out=arm_out)


def joints(rig):
    """J(name) -> the joint's position in the sculpting pose."""
    return lambda n: rig.J[rig.i[n]]


# ---- colour ---------------------------------------------------------------------------------------


def grave(base, seed=1, livid=0.5, dark=0.72):
    """Grave-clay skin: the base tone with a little hand-mixed variation and darker, greener
    lividity blotches (never violet: the night is violet, and they must part from it)."""
    B = hexcol(base)
    L = B * dark * V(0.94, 1.0, 0.86)

    def f(pos, nrm=None):
        k = 0.94 + 0.06 * noise3(pos, 11, seed) + 0.03 * noise3(pos, 37, seed + 1)
        c = B[None] * k[:, None]
        w = livid * smoothstep(0.15, 0.75, noise3(pos, 6, seed + 2))
        return mix(c, L, w)
    return f


def mould_w(pos, scale=14, seed=5, amount=1.0):
    """0..1 where bile-green mould grows (blotches; multiply by where it may grow)."""
    return amount * smoothstep(0.35, 0.8, noise3(pos, scale, seed) + 0.35 * noise3(pos, scale * 3, seed + 1))


def hem_dirt(pos, hem_y, rise=0.16, seed=3):
    """0..1: grave dirt rising from a hem at hem_y (ragged)."""
    y = pos[:, 1] - hem_y
    return smoothstep(rise, 0.0, y + 0.03 * noise3(pos, 18, seed))


def value(c):
    """HSV value of an sRGB colour (the world rules use it)."""
    return float(np.max(c))


# ---- the head -------------------------------------------------------------------------------------


def head_parts(hj, P):
    """The fields of a gaunt head (absolute sculpting space). P (all offsets from the head joint hj):
      cran (centre, radii)      the cranium
      face (centre, radii)      the face mass under it (cheekbones to the upper teeth)
      brow (y, z, r, half-width)  the brow ridge
      eyes [(centre, radii) left, right]   the sockets (cut), right bigger
      nose (top, bottom, r), notch (centre, radii)  the nose ridge and its rotted notch
      hollow (x, y, z, radii)   the sunken cheeks (cut, mirrored)
      mouth (y, z)              where the upper teeth end (the jaw takes over below)
      ears (x, y, z, radii)     optional
      extra(p), cut(p)          optional fields added to / cut from the head (absolute space)
    Returns (head, sockets, palate, teeth) fields."""
    c0, r0 = hj + P["cran"][0], np.asarray(P["cran"][1], float)
    fc, fr = hj + P["face"][0], np.asarray(P["face"][1], float)
    by, bz, br, bw = P["brow"]
    eyes = [(hj + c, np.asarray(r, float)) for c, r in P["eyes"]]
    nt, nb, nr = hj + P["nose"][0], hj + P["nose"][1], P["nose"][2]
    notch_c, notch_r = hj + P["notch"][0], np.asarray(P["notch"][1], float)
    hx, hy, hz, hr = P["hollow"]
    my, mz = P["mouth"]

    def sockets(p):
        d = ell(p, eyes[0][0], eyes[0][1])
        return np.minimum(d, ell(p, eyes[1][0], eyes[1][1]))

    def teeth(p):
        # The upper row: a shallow arc of blocks at the mouth line (gaps cut by a sine).
        q = p - (hj + V(0, my - 0.008, mz - 0.03))
        arc = np.hypot(q[:, 0] / 1.0, (q[:, 2] + 0.0) / 0.75) - fr[0] * 0.62
        d = np.maximum(np.abs(arc) - 0.009, np.abs(q[:, 1]) - 0.012)
        d = np.maximum(d, -q[:, 2] - 0.02)
        return d + 0.002 * (np.sin(q[:, 0] * 240) > 0.6)

    def head(p):
        d = ell(p, c0, r0)
        d = smin(d, ell(p, fc, fr), 0.04)
        d = smin(d, capsule(p, hj + V(-bw, by, bz), hj + V(bw, by, bz), br), 0.02)
        d = smin(d, sd_round_cone(p, nt, nb, nr * 0.8, nr), 0.012)
        if "ears" in P:
            ex, ey, ez, er = P["ears"]
            for sx in (1, -1):
                d = smin(d, ell(p, hj + V(ex * sx, ey, ez), er), 0.01)
        if "extra" in P:
            d = smin(d, P["extra"](p), 0.015)
        # Sunken cheeks, then the sockets and the nose notch.
        for sx in (1, -1):
            d = smax(d, -ell(p, hj + V(hx * sx, hy, hz), hr), 0.02)
        d = smax(d, -sockets(p), 0.008)
        if "cut" in P:
            d = smax(d, -P["cut"](p), 0.008)
        d = smax(d, -ell(p, notch_c, notch_r), 0.006)
        # Nothing below the mouth line in front (the jaw is there); the teeth hang from it.
        cut = (hj[1] + my) - p[:, 1]
        front = smoothstep(hj[2] + mz - 0.09, hj[2] + mz - 0.04, p[:, 2])
        d = np.where(front > 0, smax(d, cut * front + (1 - front) * -1, 0.006), d)
        d = smin(d, teeth(p), 0.004)
        return d + 0.0015 * noise3(p, 50, 3)

    def palate(p):
        """Inside the mouth: under the upper teeth and behind them."""
        q = p - (hj + V(0, my + 0.02, mz - 0.06))
        return ell(q, V(0, 0, 0), V(fr[0] * 0.6, 0.035, 0.07))

    return head, sockets, palate, teeth


def add_head(ch, rig, P, skin, tris=1300, step=0.0035, name="head"):
    """The head piece on the Head bone: grave skin, black sockets and nose notch, muted teeth, a
    dark palate (seen when the jaw drops). Returns the head's fields (head_parts)."""
    hj = rig.J[rig.i["Head"]]
    head, sockets, palate, teeth = head_parts(hj, P)
    notch_c, notch_r = hj + P["notch"][0], np.asarray(P["notch"][1], float)

    def colour(pos, nrm):
        c = skin(pos, nrm)
        dark = np.clip(np.maximum(smoothstep(0.004, -0.004, sockets(pos)), smoothstep(0.006, -0.003, ell(pos, notch_c, notch_r * 1.1))), 0, 1)
        c = mix(c, HOLE, dark)
        c = mix(c, TOOTH * (0.92 + 0.08 * noise3(pos, 90, 4))[:, None], smoothstep(0.0025, 0.0, teeth(pos)))
        return mix(c, HOLE, smoothstep(0.01, -0.005, palate(pos)) * smoothstep(0.2, -0.4, nrm[:, 1]))
    lo = hj + np.minimum(P["cran"][0] - np.asarray(P["cran"][1]), P["face"][0] - np.asarray(P["face"][1])) - 0.05
    hi = hj + np.maximum(P["cran"][0] + np.asarray(P["cran"][1]), P["face"][0] + np.asarray(P["face"][1])) + 0.05
    ch.add(name, head, lo, hi, step, colour, "Head", tris=tris, inside=lambda p: np.minimum(sockets(p), ell(p, notch_c, notch_r)))
    return head, sockets


def add_jaw(ch, rig, J, skin, tris=420, step=0.003):
    """The lower jaw on the Jaw bone: a bowl from the chin back to the hinges, open on top (the
    mouth), dark inside, with a ragged lower row of teeth along its front rim. J (absolute):
      centre, radii   the bowl's outer ellipsoid; wall: its thickness
      top             the rim's height (the mouth line), back: nothing behind this z
      chin            optional (centre, radii) added under the front: a long or a heavy chin
      teeth           the teeth's top height above the rim; gaps: sine frequency of the gaps"""
    c, r, wall, top, back = J["centre"], np.asarray(J["radii"], float), J["wall"], J["top"], J["back"]

    def inner(p):
        return ell(p, c + V(0, wall * 1.6, 0.0), r - wall)

    def rows(p):
        q = p - c
        rr = np.hypot(q[:, 0] / (r[0] - wall * 0.5), q[:, 2] / (r[2] - wall * 0.5))
        d = np.maximum(np.abs(rr - 1) * min(r[0], r[2]) - 0.006, np.abs(p[:, 1] - top - J.get("teeth", 0.01) * 0.5) - J.get("teeth", 0.01) * 0.5)
        d = np.maximum(d, (c[2] + r[2] * 0.15) - p[:, 2])
        gaps = (np.sin(np.arctan2(q[:, 0], q[:, 2]) * J.get("gaps", 22)) > 0.55) * 0.004
        return d + gaps

    def jaw(p):
        d = ell(p, c, r)
        if "chin" in J:
            d = smin(d, ell(p, J["chin"][0], J["chin"][1]), 0.02)
        d = smax(d, -inner(p), 0.004)
        d = smax(d, p[:, 1] - top, 0.003)
        d = smax(d, back - p[:, 2], 0.01)
        d = smin(d, rows(p), 0.003)
        return d + 0.001 * noise3(p, 60, 9)

    def colour(pos, nrm):
        cc = skin(pos, nrm)
        ins = smoothstep(0.004, -0.006, inner(pos) - 0.004) * smoothstep(-0.2, 0.4, nrm[:, 1] + 0.3)
        cc = mix(cc, HOLE, np.clip(ins, 0, 1))
        return mix(cc, TOOTH * 0.95, smoothstep(0.002, 0.0, rows(pos)))
    lo, hi = c - r - 0.04, c + r + 0.04
    lo = np.minimum(lo, J["chin"][0] - J["chin"][1] - 0.03) if "chin" in J else lo
    ch.add("jaw", jaw, lo, hi, step, colour, "Jaw", tris=tris, inside=inner)


def add_pip(ch, name, channel, c, size, normal=(0, 0, 1), tris=60):
    """An eye pip on a glow channel: a small proud dome (half-width, half-height, depth) facing
    `normal`, corpse violet (the alertEyes controller recolours it at run time)."""
    n = normalize(np.asarray(normal, float))
    R = rot(np.cross([0, 0, 1.0], n) if abs(n[2]) < 0.999 else [1, 0, 0], np.degrees(np.arccos(np.clip(n[2], -1, 1))))
    s = np.asarray(size, float)
    f = lambda p: ell(p, c, s, R)  # noqa: E731
    m = float(max(s)) + 0.012
    ch.add(name, f, c - m, c + m, min(0.0012, float(min(s)) / 3), hexcol(CORPSE_VIOLET), "Head", mat="glow", glow=channel, tris=tris, ao=0)


def hug(f, pts, centre, lift=0.004, reach=0.3):
    """Each point moved onto the surface of the field f along the ray from `centre` through it,
    then `lift` m further out (bands, straps and scarves that lie on a head)."""
    centre = np.asarray(centre, float)
    t = np.linspace(reach, 0.0, 901)
    out = []
    for p in np.atleast_2d(np.asarray(pts, float)):
        d = (p - centre) / np.linalg.norm(p - centre)
        vals = f(centre[None] + t[:, None] * d[None])
        k = int(np.argmax(vals < 0)) if (vals < 0).any() else len(t) - 1
        out.append(centre + (t[k] + lift) * d)
    return np.array(out)


def seat(f, c, r, n0=(0, 0, 1), lift=0.0025, k=16):
    """A disc of radius r laid on the surface of f round the point c, facing about n0 (a coin on an
    eye, a patch on a cheek): the plane through the surface under its rim, raised until the whole
    rim clears the surface by `lift`. Returns (centre, normal)."""
    n0 = np.asarray(n0, float) / np.linalg.norm(n0)
    a = np.cross(n0, [0, 1.0, 0])
    a /= np.linalg.norm(a)
    b = np.cross(a, n0)
    ang = np.linspace(0, 2 * np.pi, k, endpoint=False)
    ring = np.asarray(c, float)[None] + r * (np.cos(ang)[:, None] * a + np.sin(ang)[:, None] * b)
    t = np.linspace(0.12, -0.12, 961)
    pts = []
    for q in ring:
        vals = f(q[None] + t[:, None] * n0[None])
        j = int(np.argmax(vals < 0)) if (vals < 0).any() else len(t) - 1
        pts.append(q + t[j] * n0)
    pts = np.array(pts)
    m = pts.mean(0)
    n = np.linalg.svd(pts - m)[2][-1]
    n = n if n @ n0 > 0 else -n
    h = float(np.max((pts - m) @ n))
    return m + n * (h + lift), n


def disc(c, n, r, t):
    """A coin: an ellipsoid disc of radius r and half-thickness t facing n."""
    n = np.asarray(n, float) / np.linalg.norm(n)
    R = rot(np.cross([0, 0, 1.0], n) if abs(n[2]) < 0.999 else [1, 0, 0], np.degrees(np.arccos(np.clip(n[2], -1, 1))))
    return lambda p: ell(p, c, V(r, r, t), R)


# ---- limbs ----------------------------------------------------------------------------------------


def limb(pts, radii, k=0.02, flat=None):
    """A limb through joints with radii (chain of round cones, smoothly joined)."""
    pts = [np.asarray(q, float) for q in pts]
    return lambda p: chain(p, pts, radii, k)


def hand_paddle(rig, side, length, width, thick, fingers=4, splay=4.0, curl=10.0, thumb=True, finger_r=None):
    """An open hand in the Hand bone's frame (palm down in the T-pose: -Y), fingers grouped or
    splayed: a palm block, `fingers` round-cone fingers fanned by `splay` degrees and curled
    `curl` degrees toward the palm, and a thumb. Returns a field in sculpting space."""
    bone = side + "Hand"
    sx = 1 if side == "Left" else -1
    palm = length * 0.45
    fr = finger_r or width / (fingers * 2.2)

    def f(q):
        # q: local coordinates, x along the hand (mirrored for the right so both are sculpted alike)
        q = q * [sx, 1, 1]
        d = ell(q, V(palm * 0.5, 0, 0), V(palm * 0.62, thick * 0.5, width * 0.5))
        for i in range(fingers):
            t = (i - (fingers - 1) / 2) / max(fingers - 1, 1)
            a = np.radians(t * splay * (fingers - 1))
            base = V(palm * 0.95, -thick * 0.05, t * width * 0.8)
            L = (length - palm) * (1.0 - 0.18 * abs(t) * 2)
            mid = base + L * 0.5 * V(np.cos(a), 0, np.sin(a))
            tip = mid + L * 0.5 * V(np.cos(a) * np.cos(np.radians(curl)), -np.sin(np.radians(curl)), np.sin(a))
            d = smin(d, sd_round_cone(q, base, mid, fr * 1.1, fr), 0.01)
            d = smin(d, sd_round_cone(q, mid, tip, fr, fr * 0.8), 0.006)
        if thumb:
            tb = V(palm * 0.25, -thick * 0.1, width * 0.45)
            d = smin(d, sd_round_cone(q, tb, tb + V(palm * 0.55, -thick * 0.3, width * 0.35), fr * 1.25, fr * 0.95), 0.012)
        return d
    return rig.local(bone, f)


def fist(rig, side, size, knuckles=4):
    """A mallet fist in the Hand bone's frame: a rounded block (size = length, height, width) with
    a row of knuckle bumps on the front and a thumb wrapped over the fingers."""
    bone = side + "Hand"
    sx = 1 if side == "Left" else -1
    L, H, W = size

    def f(q):
        q = q * [sx, 1, 1]
        from sculpt import box
        d = box(q, V(L * 0.5, 0, 0), V(L * 0.5, H * 0.5, W * 0.5), r=min(H, W) * 0.35)
        for i in range(knuckles):
            t = (i - (knuckles - 1) / 2) / max(knuckles - 1, 1)
            d = smin(d, sphere(q, V(L * 0.92, H * 0.18, t * W * 0.72), min(H, W) * 0.2), 0.012)
        d = smin(d, sd_round_cone(q, V(L * 0.25, -H * 0.2, W * 0.5), V(L * 0.8, -H * 0.42, W * 0.2), H * 0.18, H * 0.15), 0.012)
        return d
    return rig.local(bone, f)


def bare_foot(ankle, toe_joint, length, width, height, toes=True):
    """A bare foot (absolute): heel under the ankle, the sole on y = ankle_y - height, toes as
    a soft row (a gnarled lump at game size)."""
    a = np.asarray(ankle, float)
    t = np.asarray(toe_joint, float)
    fwd = normalize(V(t[0] - a[0], 0, t[2] - a[2]))
    side = np.cross([0, 1.0, 0], fwd)
    sole = a[1] - height

    def f(p):
        heel = V(a[0], sole + height * 0.45, a[2] - length * 0.12)
        ball = V(t[0], sole + height * 0.3, a[2] + length * 0.62)
        d = sd_round_cone(p, heel, ball, height * 0.45, height * 0.3)
        d = smin(d, sd_round_cone(p, a + V(0, -height * 0.1, 0), heel + fwd * length * 0.12, height * 0.42, height * 0.45), 0.03)
        d = smin(d, ell(p, ball + fwd * length * 0.02, V(width * 0.5, height * 0.3, length * 0.16)), 0.02)
        if toes:
            for i in range(5):
                tt = (i - 2) / 2
                tp = ball + fwd * (length * (0.2 - 0.05 * abs(tt))) + side * tt * width * 0.38 + V(0, -height * 0.08, 0)
                d = smin(d, sphere(p, tp, height * (0.16 - 0.03 * abs(tt))), 0.012)
        return smax(d, sole - p[:, 1], 0.004)
    return f


# ---- cloth ----------------------------------------------------------------------------------------


def oval_body(centre_x, centre_z, prof, y0, y1, hem=None, seed=1, z_shift=None):
    """A torso, smock or shirt with an elliptical section: prof(y) -> (rx, rz) half-widths at
    height y, from y0 (hem) to y1 (shoulders, rounded off). hem = (scale of the ragged edge).
    z_shift(y) moves the section's centre forward (a barrel chest, a stoop)."""
    def f(p):
        y = np.clip(p[:, 1], y0, y1)
        rx, rz = prof(y)
        zc = centre_z + (z_shift(y) if z_shift else 0)
        qx, qz = (p[:, 0] - centre_x) / rx, (p[:, 2] - zc) / rz
        d = (np.hypot(qx, qz) - 1) * np.minimum(rx, rz)
        d = np.maximum(d, p[:, 1] - y1)
        bottom = y0 - p[:, 1]
        if hem:
            bottom = bottom + ragged(p, V(centre_x, y0, centre_z), hem, seed)
        return smax(d, bottom, 0.006)
    return f


# ---- budget ---------------------------------------------------------------------------------------


def fit_budget(ch, target):
    """Decimate the field pieces (not direct meshes, glows or pieces under 200 triangles) so the
    whole character fits `target` triangles. Attributes move to the new vertices from the
    nearest old one; normals come from the piece's field again. Returns the new total."""
    import fast_simplification
    from scipy.spatial import cKDTree
    total = ch.triangles()
    if total <= target:
        return total
    can = [pc for pc in ch.pieces if pc.f is not None and pc.mat != "glow" and len(pc.tris) >= 200]
    fixed = total - sum(len(pc.tris) for pc in can)
    k = max(0.2, (target - fixed) / max(1, total - fixed)) * 0.995
    for pc in can:
        n = int(len(pc.tris) * k)
        pos, tris = fast_simplification.simplify(pc.pos.astype(np.float32), pc.tris.astype(np.int32), target_count=n, agg=5)
        pos, tris = pos.astype(float), tris.astype(np.int64)
        idx = cKDTree(pc.pos).query(pos)[1]
        for key in ("col", "alpha", "pattern", "j", "w", "occ", "puv"):
            setattr(pc, key, getattr(pc, key)[idx])
        e = 0.0015
        pc.nrm = normalize(np.stack([pc.f(pos + d) - pc.f(pos - d) for d in np.eye(3) * e], 1))
        pc.pos, pc.tris = pos, tris
    return ch.triangles()


# ---- info -----------------------------------------------------------------------------------------


def unburied_info(title, posture, jaw, palette, notes=""):
    """The info fields every one of the Unburied carries (contract 3.1). The bake adds height,
    floor, hips, shading, glow ({pipL, pipR}), anchors, triangles and bones."""
    return {
        "title": title,
        "unburied": True,
        "posture": posture,
        "jaw": {"bone": "Jaw", "axis": [1, 0, 0], **jaw,
                "note": "+X opens; past `before` only once the head is back `headBackFirst` degrees (the one hinge that opens too far)"},
        "alertEyes": {"channels": ["pipL", "pipR"], "colours": list(ALERT_COLOURS), "gains": list(ALERT_GAINS), "blind": 0.1,
                      # The look at rest is the unaware row (dress.rest via restGlows), so nothing pops when the controller starts.
                      "rest": {"pipL": {"channel": "pipL", "rest": ALERT_COLOURS[0], "restGain": ALERT_GAINS[0]},
                               "pipR": {"channel": "pipR", "rest": ALERT_COLOURS[0], "restGain": ALERT_GAINS[0]}},
                      "note": "act alert 0..1 lerps the pips through colours/gains (unaware, suspicious, searching, hunting); "
                              "dark 1 (blinded) sets the gain to `blind`. Corpse violet at low gain: they never pour light"},
        "shadow": "blob",
        "palette": palette,
        "note": notes,
    }
