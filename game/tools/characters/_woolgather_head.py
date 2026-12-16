"""Old Woolgather's head (bible 3.3, Head and face; row 3): a wolf's skull with sad soft parts.
A domed cranium, a 2.5 cm stop under the brow bar, a straight bridge sloping 14 degrees down to a
drip nose and kinked 4 degrees to his right, hanging upper lips over an overbite with a portcullis
of upper teeth, no chin: the lower jaw melts into two dewlap rolls. The lip seam runs on, hidden,
under the cheek ruffs to the hinge below the ear, so at 65 degrees the head opens like a pedal
bin onto a dark maw, a zigzag ridge of lower teeth and a slab tongue. Mismatched glowing domes in
black lid rings, the left half under a drooping scarred lid; one pale brow bar notched over each
eye's outer half; mutton-chop ruffs; tall leaf ears, the left one notched and kinked."""

import numpy as np

from sculpt import capsule, ell, join_meshes, sheet_mesh, mix, noise3, normalize, rot, sd_round_cone, smax, smin, smoothstep, sphere, spline, sweep, torus, tri_wave

from characters._woolgather_body import cone
from characters._woolgather_common import (EAR_BASE, EYE_CALM, EYE_L, EYE_R, FROST, HINGE, MAUVE, MAW, MOON, NOSE, SCAR, SEAM_FRONT, SLATE, SOCKET,
                                           SOOT, TONGUE, TOOTH, V, direct, ear_axis)

# ---- the lip seam: a plane through the hinge and the front of the lower jaw -----------------------
SEAM_D = normalize(SEAM_FRONT - HINGE)                 # along the seam, forward and down
SEAM_N = normalize(V(0, SEAM_D[2], -SEAM_D[1]))        # its upward normal
STOP_Z = 0.468                                         # where the bridge leaves the brow
KINK = rot([0, 1, 0], -4)                              # the muzzle kinks 4 degrees to his right (-x)
PIVOT = V(0, 1.95, STOP_Z)
JAW_FRONT = 0.728


def seam(p):
    """Signed height above the lip seam plane."""
    return (p - HINGE) @ SEAM_N


def muzzle_local(p):
    """Points in the straight muzzle's frame (undoing the kink)."""
    return (p - PIVOT) @ KINK + PIVOT


def bridge_y(z):
    return 1.972 - (z - STOP_Z) * np.tan(np.radians(14))


def muzzle_w(z):
    """Half-width of the muzzle: 0.08 at the root to 0.055 at the nose, rounded in at its end."""
    w = np.interp(z, [0.40, STOP_Z, 0.78, 0.84], [0.095, 0.08, 0.055, 0.05])
    end = np.sqrt(np.clip(1 - (np.clip(z - 0.72, 0, None) / 0.095) ** 2, 0.03, 1))
    return w * (0.5 + 0.5 * end)


def lip_line(z):
    """The bottom of the upper head in profile (the hanging upper lips): the flews droop in a
    heavy lobe at the mouth's corners, below the line of the teeth, then rise toward the front,
    curling up into the rounded end under the drip nose."""
    return np.interp(z, [0.40, 0.46, 0.51, 0.56, 0.61, 0.66, 0.70, 0.74, 0.78, 0.81],
                     [1.815, 1.790, 1.748, 1.738, 1.752, 1.778, 1.792, 1.801, 1.822, 1.868])


def teeth_line(z):
    """The line the upper teeth hang from (the lip line before the flews droop at the corners)."""
    return np.interp(z, [0.40, 0.50, 0.60, 0.68, 0.74, 0.78, 0.81], [1.815, 1.803, 1.790, 1.790, 1.801, 1.822, 1.868])


def lip_drop(z):
    """How far (along the seam's normal) the hanging lips reach below the lip seam."""
    return np.maximum(0.032, (seam_y(z) - lip_line(z)) * 0.98 + 0.008)


def seam_y(z):
    """The lip seam's height at z (in the straight muzzle's frame)."""
    return HINGE[1] + (z - HINGE[2]) * (SEAM_D[1] / SEAM_D[2])


def jaw_w(z):
    """Half-width of the lower jaw: narrower than the lips everywhere (an overbite)."""
    return np.interp(z, [0.26, 0.40, 0.50, 0.70, 0.76], [0.115, 0.10, 0.058, 0.040, 0.034])


# ---- the eyes ---------------------------------------------------------------------------------------


PROUD = 0.010                                          # the domes stand this far out of their sockets' seats


def eye(side):
    """side -1 = his right (8 cm, the full moon), +1 = his left (6.4 cm, half lidded). Returns
    (base centre, axis, sphere centre, sphere radius, base radius). The dome stands PROUD of the
    socket's seat (rule 5: every eye shows in pure profile)."""
    c = EYE_R if side < 0 else EYE_L
    a = 0.040 if side < 0 else 0.032
    h = 0.02
    r = (a * a + h * h) / (2 * h)
    axis = normalize(rot([0, 1, 0], 15 * side) @ rot([1, 0, 0], 3) @ V(0, 0, 1))
    base = c + axis * (0.012 + PROUD)
    apex = base + axis * h
    return base, axis, apex - axis * r, r, a


def socket_field(p):
    d = np.full(len(p), 1.0)
    for s in (1, -1):
        base, axis, C, r, a = eye(s)
        seat = base - axis * PROUD
        d = np.minimum(d, ell(p, seat - axis * 0.004, V(a + 0.012, a + 0.012, 0.022), R=np.stack([np.cross(V(0, 1, 0), axis), V(0, 1, 0), axis], 1)))
    return d


# ---- the upper head (on Head) -----------------------------------------------------------------------


def cranium(p):
    d = ell(p, V(0, 1.937, 0.335), V(0.14, 0.123, 0.15))
    d = smin(d, ell(p, V(0, 1.872, 0.375), V(0.13, 0.072, 0.115)), 0.05)              # cheeks (zygomatic width)
    d = smin(d, ell(p, V(0, 1.905, 0.25), V(0.11, 0.09, 0.08)), 0.05)                 # the back of the skull into the neck
    return d


def muzzle(p):
    q = muzzle_local(p)
    z = q[:, 2]
    w = muzzle_w(z)
    top = bridge_y(z)
    bot = lip_line(z) - 0.002
    hh = (top - bot) / 2
    yc = (top + bot) / 2
    # a rounded box section: flat-ish top, rounded sides; its bottom hangs below the lip seam and
    # is cut back to the seam except on the outer walls: the hanging upper lips
    sx = np.abs(q[:, 0]) / w
    sy = (q[:, 1] - yc) / hh
    e = (np.maximum(sx, 0) ** 3.2 + np.abs(sy) ** 3.2) ** (1 / 3.2) - 1
    d = e * np.minimum(np.minimum(w, hh), 0.065) * 0.9
    d = smax(d, z - 0.808, 0.02)                                    # the rounded end sits back: the nose hangs off it
    d = smax(d, (STOP_Z - 0.10) - z, 0.02)
    return d


NOSE_C = V(0, 1.810, 0.807)
NOSE_FRONT = 0.840                                     # the flat front: 3 cm proud of the lip's end


def nose_field(p):
    """A drip, taller than wide: a bulb 7.4 cm across and 9.4 cm tall, 15 cm from where it
    leaves the bridge to its sagging bottom. A narrow ridge running down the top of the bridge
    swells into the heavy bulb, its front pressed flat, hanging 3 cm past the upper lip."""
    q = muzzle_local(p)
    d = ell(q, NOSE_C, V(0.037, 0.043, 0.034))                                           # the bulb
    d = smin(d, ell(q, NOSE_C + V(0, -0.019, 0.002), V(0.034, 0.030, 0.031)), 0.014)     # sagging fullest at the bottom
    d = smin(d, sd_round_cone(q, V(0, 1.905, 0.742), V(0, 1.866, 0.792), 0.012, 0.030), 0.024)   # narrowing up onto the bridge
    d = smax(d, q[:, 2] - NOSE_FRONT, 0.009)                                             # the flat front
    return smax(d, -nostrils(p), 0.003)


def nostrils(p):
    """Two comma-shaped pits low on the flat front, curling out and back."""
    q = muzzle_local(p)
    d = np.full(len(p), 1.0)
    for s in (1, -1):
        d = np.minimum(d, ell(q, V(0.0160 * s, 1.794, NOSE_FRONT), V(0.0100, 0.0075, 0.011), R=rot([0, 0, 1], 30 * s)))
        d = np.minimum(d, ell(q, V(0.0245 * s, 1.787, NOSE_FRONT - 0.006), V(0.006, 0.0048, 0.009)))
    return d


def lip_mask(p):
    """1 on the hanging upper lips: the outer walls of the muzzle and the front under the nose."""
    q = muzzle_local(p)
    z = q[:, 2]
    w = muzzle_w(z)
    side = smoothstep(w - 0.030, w - 0.016, np.abs(q[:, 0])) * smoothstep(0.44, 0.52, z)
    front = smoothstep(JAW_FRONT + 0.004, JAW_FRONT + 0.018, z)
    return np.clip(np.maximum(side, front), 0, 1) * smoothstep(0.85, 0.78, z)


def upper_field(p):
    d = smin(cranium(p), muzzle(p), 0.045)
    d = smin(d, nose_field(p) + 0.006, 0.01)                         # the nose sits in a little bed
    # the stop: a step under the brow bar into the bridge
    d = smax(d, -ell(p, V(0, 1.995, STOP_Z + 0.03), V(0.06, 0.022, 0.03)), 0.02)
    # cut along the lip seam, except the hanging upper lips (2.4 cm) and behind the hinge
    cut = -seam(p) - lip_drop(muzzle_local(p)[:, 2]) * lip_mask(p)
    behind = smoothstep(HINGE[2] + 0.02, HINGE[2] - 0.04, p[:, 2])
    d = smax(d, cut - behind * 0.2, 0.005)
    d = smax(d, -socket_field(p), 0.008)
    return d + 0.0015 * noise3(p, 45, 3)


def head_colour(pos, nrm):
    q = muzzle_local(pos)
    muz = smoothstep(STOP_Z - 0.02, STOP_Z + 0.04, q[:, 2])
    chops = smoothstep(1.90, 1.84, pos[:, 1]) * smoothstep(0.30, 0.40, pos[:, 2])
    c = mix(SLATE, FROST, np.maximum(muz, chops)) * (0.94 + 0.07 * noise3(pos, 20, 6))[:, None]
    # the hanging flews' edge: a dark, wet-looking rim, so the droop past the teeth reads against the pale jaw
    rim = (lip_mask(pos) > 0.5) * smoothstep(0.014, 0.004, q[:, 1] - lip_line(q[:, 2])) * smoothstep(0.45, 0.50, q[:, 2])
    c = mix(c, SLATE * 0.55, rim * 0.85)
    palate = (seam(pos) < 0.004) & (np.sum(nrm * SEAM_N, 1) < -0.5) & (lip_mask(pos) < 0.5)
    inner_lip = (lip_mask(pos) > 0.5) & (seam(pos) < -0.006)
    c = np.where((palate | inner_lip & (np.abs(q[:, 0]) < muzzle_w(q[:, 2]) - 0.02))[:, None], MAW, c)
    return c


def upper_teeth():
    """A portcullis of six narrow upper teeth a side, uneven, one gap, rooted inside the lips and
    hanging 1.5-4 cm clear of the lip line outside the narrow lower jaw (the overbite); his right
    canine shows 5 cm, splayed 15 degrees forward."""
    teeth = []
    zs = [0.741, 0.731, 0.708, 0.684, 0.652, 0.612]
    for s in (1, -1):
        vis = [0.018, 0.022, 0.038, 0.016, 0.026, 0.019] if s > 0 else [0.02, 0.016, 0.05, 0.024, 0.015, 0.024]
        for k, z in enumerate(zs):
            if s > 0 and k == 3:
                continue                                    # the gap
            x = s * (0.013 + 0.011 * k if k < 2 else jaw_w(z) + 0.006)
            y0 = seam_y(z) + 0.006
            length = y0 - (teeth_line(z) - vis[k])
            base = KINK @ (V(x, y0, z) - PIVOT) + PIVOT
            r0 = 0.0042 if k != 2 else 0.006
            d = V(0.10 * s * (k > 1), -1, 0.05 + 0.04 * np.sin(k * 2.1 + s))
            if s < 0 and k == 2:
                d = rot([1, 0, 0], -15) @ V(-0.08, -1, 0)                  # the right canine splays forward
            teeth.append(cone(base, d, length, r0, bend=(0, 0, 0.04), n=4, seg=5, power=0.9))
    return join_meshes(teeth)


def add_head(ch, rig):
    lo, hi = V(-0.20, 1.70, 0.12), V(0.20, 2.10, 0.86)
    ch.add("head", upper_field, lo, hi, 0.0028, head_colour, "Head", pattern="fur", tris=1760, inside=socket_field)
    ch.add("nose", nose_field, V(-0.09, 1.74, 0.64), V(0.07, 1.93, 0.88), 0.002, NOSE, "Head", mat="gloss", tris=300,
           inside=nostrils)
    ch.add_mesh("teeth", upper_teeth(), lambda pos, nrm: TOOTH * (0.94 + 0.08 * noise3(pos, 90, 2))[:, None], "Head")
    add_eyes(ch)
    add_brow(ch, rig)
    add_ruffs(ch)
    add_ears(ch)
    add_jaw(ch, rig)
    add_maw(ch, rig)
    add_neck(ch, rig)


# ---- the lower jaw (on Jaw): narrower than the lips, no chin, two dewlap rolls ----------------------


def jaw_shape(p):
    q = muzzle_local(p)
    z = q[:, 2]
    wj = jaw_w(z)                                                                     # inside the lips: an overbite
    yb = SEAM_FRONT[1] + (SEAM_FRONT[2] - z) * (-SEAM_D[1] / SEAM_D[2])            # the seam's height at z
    depth = np.interp(z, [0.26, 0.40, 0.55, 0.72], [0.10, 0.08, 0.05, 0.038])
    sx = np.abs(q[:, 0]) / wj
    sy = (q[:, 1] - (yb - depth / 2)) / (depth / 2)
    e = (sx ** 2.6 + np.abs(sy) ** 2.6) ** (1 / 2.6) - 1
    d = e * np.minimum(wj, depth / 2) * 0.85
    d = smax(d, z - JAW_FRONT, 0.03)
    d = smax(d, (HINGE[2] - 0.03) - z, 0.03)
    return d


def trough(p):
    """The mouth's floor between the lower teeth: where the tongue lies, hidden when shut."""
    q = muzzle_local(p)
    z = q[:, 2]
    wj = np.interp(z, [0.30, 0.40, 0.50, 0.70, 0.76], [0.09, 0.08, 0.052, 0.026, 0.02])
    yb = HINGE[1] + (z - HINGE[2]) * (SEAM_D[1] / SEAM_D[2])
    d = np.maximum(np.abs(q[:, 0]) - (wj - 0.011), (yb - 0.032) - q[:, 1])
    return np.maximum(d, np.maximum(z - (JAW_FRONT - 0.03), (HINGE[2] + 0.07) - z))


def front_roll(p):
    """The front dewlap roll (on Jaw): fattest in front, hung from the jaw's underside by a soft
    fold, so no daylight shows between them."""
    roll = ell(p, V(0, 1.727, 0.612), V(0.066, 0.036, 0.106))
    web = ell(p, V(0, 1.757, 0.600), V(0.050, 0.030, 0.118))
    return roll, web


def jaw_field(p):
    d = jaw_shape(p)
    roll, web = front_roll(p)
    d = smin(d, smin(roll, web, 0.025), 0.03)
    d = smax(d, seam(p) + 0.003, 0.004)
    d = smax(d, -trough(p), 0.006)
    return d + 0.0015 * noise3(p, 45, 8)


def lower_teeth_field(p):
    """A zigzag ridge of about ten lower teeth a side along the jaw's top inner edge."""
    q = muzzle_local(p)
    z = q[:, 2]
    wj = np.interp(z, [0.30, 0.40, 0.50, 0.70, 0.76], [0.09, 0.08, 0.052, 0.026, 0.02])
    yb = HINGE[1] + (z - HINGE[2]) * (SEAM_D[1] / SEAM_D[2])
    ridge = np.hypot(np.abs(q[:, 0]) - wj, (q[:, 1] - (yb - 0.004))) - 0.006
    zig = 1 - np.abs(2 * ((z * 1000 / 26) % 1.0) - 1)                                  # ten teeth over 0.26 m
    ridge = smax(ridge, (q[:, 1] - (yb + 0.003 + 0.012 * zig)), 0.002)
    ridge = smax(ridge, smax(0.40 - z, z - JAW_FRONT + 0.005, 0.01), 0.01)
    return ridge


def tongue_field(p):
    q = muzzle_local(p)
    yb = HINGE[1] + (q[:, 2] - HINGE[2]) * (SEAM_D[1] / SEAM_D[2])
    slab = np.abs(q[:, 1] - (yb - 0.027)) - 0.0065
    outline = np.sqrt((q[:, 0] / 0.040) ** 2 + ((q[:, 2] - 0.53) / 0.16) ** 2) - 1
    d = smax(slab, outline * 0.045, 0.008)
    return d


def add_jaw(ch, rig):
    def colour(pos, nrm):
        # throat-tuft frost, the creases between the jaw, its roll and the neck's roll shaded
        roll, web = front_roll(pos)
        crease = np.maximum(fillet(jaw_shape(pos), np.minimum(roll, web), 0.03), smoothstep(0.012, 0.0, neck_field(pos)))
        c = FROST * (0.97 + 0.07 * noise3(pos, 22, 4) - 0.30 * crease)[:, None]
        top = ((seam(pos) > -0.012) & (np.sum(nrm * SEAM_N, 1) > 0.4)) | (trough(pos) < 0.004)
        return np.where(top[:, None], MAW, c)
    ch.add("jaw", jaw_field, V(-0.15, 1.66, 0.18), V(0.15, 1.90, 0.78), 0.003, colour, "Jaw", pattern="fur", tris=560)
    ch.add("jawteeth", lower_teeth_field, V(-0.12, 1.74, 0.36), V(0.12, 1.92, 0.76), 0.0022, TOOTH, "Jaw", tris=260)
    ch.add("tongue", tongue_field, V(-0.08, 1.73, 0.33), V(0.08, 1.90, 0.73), 0.0042, TONGUE, "Jaw", mat="gloss", tris=180)


# ---- eyes: glowing domes in black lid rings, pupils, the left's drooping lid, the halo -------------


def add_eyes(ch):
    for s, tag in ((-1, "R"), (1, "L")):
        base, axis, C, r, a = eye(s)
        dome = lambda p, base=base, axis=axis, C=C, r=r: smax(sphere(p, C, r), (base - axis * (0.004 + PROUD) - p) @ axis, 0.002)   # noqa: E731
        box = (base - 0.06, base + 0.06)
        ch.add(f"eye{tag}", dome, *box, 0.0028, EYE_CALM, "Head", mat="glow", glow="eyes", tris=190, ao=0)
        ring = lambda p, base=base, axis=axis, a=a: torus(p, base + axis * 0.002, a + 0.002, 0.0065, axis)   # noqa: E731
        ch.add(f"lid{tag}", ring, *box, 0.0016, SOCKET, "Head", mat="gloss", tris=160)
        # the pupil: 9 mm, gloss black, fixed, aimed a little down
        n = normalize(axis + V(0, -0.32, 0))
        pc = C + n * (r + 0.0005)
        ch.add(f"pupil{tag}", lambda p, pc=pc, n=n: ell(p, pc, V(0.0048, 0.0048, 0.0022), R=np.stack([np.cross(V(0, 1, 0), n), np.cross(n, np.cross(V(0, 1, 0), n)), n], 1)),
               pc - 0.01, pc + 0.01, 0.0009, SOCKET, "Head", mat="gloss", tris=60)
        # the halo ring (the stress-scale fallback and the Lull), at 35% of the glow colour
        halo = lambda p, base=base, axis=axis, a=a: torus(p, base - axis * 0.002, a + 0.0125, 0.0035, axis)   # noqa: E731
        ch.add(f"halo{tag}", halo, *box, 0.0014, EYE_CALM * 0.35, "Head", mat="glow", glow="halo", tris=90, ao=0)
    # the left eye's drooping bald scarred lid: a shell over its top half, sagging toward the outside
    base, axis, C, r, a = eye(1)

    def lid(p):
        d = np.abs(sphere(p, C, r + 0.006)) - 0.0035
        up = normalize(V(0, 1, 0) - axis * axis[1])
        side = np.cross(up, axis)
        edge = (p - C) @ up - (r - 0.02) * 0.0 + 0.006 + 0.009 * ((p - C) @ side) / a
        d = smax(d, -edge, 0.003)
        d = smax(d, (base - axis * 0.01 - p) @ axis, 0.003)
        return d
    ch.add("droopL", lid, base - 0.06, base + 0.06, 0.0015, SCAR, "Head", tris=150)


# ---- the brow bar (on Brow) and its lid ---------------------------------------------------------------

# The bar's centre line on his left (mirrored): raised in the middle (worried), arching up over each
# eye's outer half (the notch), then sweeping back past the eye so its trailing tuft falls behind
# the dome and never in front of it in profile.
BROW_CTRL = [(0.0, 2.041, 0.477), (0.040, 2.035, 0.473), (0.080, 2.035, 0.463), (0.110, 2.041, 0.455),
             (0.130, 2.037, 0.437), (0.146, 2.024, 0.395), (0.155, 2.012, 0.362)]


def brow_path():
    """One curved bar across both eyes, raised in the middle (worried), its ends sweeping back past the eyes."""
    left = [V(*c) for c in BROW_CTRL]
    right = [V(-c[0], c[1], c[2]) for c in BROW_CTRL[:0:-1]]
    P, _ = spline(right + left, 0.012, [np.zeros(len(left) + len(right))])
    return P


def brow_radius(x):
    return np.interp(np.abs(x), [0, 0.045, 0.09, 0.125, 0.16], [0.020, 0.023, 0.020, 0.018, 0.014])


def brow_field():
    path = brow_path()
    P, (rv,) = spline(path, 0.002, [brow_radius(path[:, 0])])
    U = normalize(np.stack([np.zeros(len(P)), np.ones(len(P)), np.full(len(P), 0.3)], 1))
    bar = sweep(P, U, rv, rv * 0.9)
    # a few shallow locks lying back over the top, so the bar is fur and not a band
    locks = []
    for x, lean in ((-0.085, -1), (-0.03, -0.4), (0.035, 0.4), (0.09, 1)):
        i = int(np.argmin(np.abs(P[:, 0] - x)))
        base = P[i] + V(0, rv[i] * 0.45, 0.004)
        Q, (r2,) = spline([base, base + V(lean * 0.010, 0.010, -0.022), base + V(lean * 0.018, 0.007, -0.045)],
                          0.002, [[0.016, 0.011, 0.002]])
        locks.append(sweep(Q, V(0, 1, 0.2), r2 * 0.45, r2))

    def f(p):
        d = bar(p)
        for t in locks:
            d = smin(d, t(p), 0.010)
        for s in (1, -1):
            base, axis, C, r, a = eye(s)
            outer = base + V(s * a * 0.6, a * 0.42, 0.010)
            d = smax(d, -ell(p, outer, V(a * 0.55, a * 0.5, 0.07)), 0.007)          # the notch over the outer half
        # a ragged lower edge: shallow dips between locks of hair
        d = d + 0.0035 * np.clip(tri_wave(p[:, 0] * 38 + 0.3) - 0.2, 0, 1) * smoothstep(2.02, 1.995, p[:, 1])
        return d + 0.0025 * noise3(p, 34, 9)
    return f, P, rv


def _project(f, p, out=0.0, iters=6, h=1e-3):
    p = np.array(p, float).reshape(-1, 3)
    for _ in range(iters):
        g = normalize(np.stack([(f(p + h * e) - f(p - h * e)) / (2 * h) for e in np.eye(3)], 1))
        p = p - g * (f(p) - out)[:, None]
    return p


def add_brow(ch, rig):
    """One shaggy bar of pale fur, 5 cm thick, notched over each eye's outer half; its outer ends
    trail 6 cm tufts down behind the eyes. A slate lid of fur joins the bar's top to the forehead
    (Head at its top edge, Brow at the bar), so when the brow drops it stretches down over the
    domes' tops and the eyes close to two pale slits instead of reappearing above the bar."""
    f, P, rv = brow_field()

    def colour(pos, nrm):
        return FROST * ((1.04 + 0.06 * noise3(pos, 30, 3)) * (0.86 + 0.14 * np.clip(nrm[:, 1] + 0.4, 0, 1)))[:, None]
    ch.add("brow", f, V(-0.2, 1.95, 0.32), V(0.2, 2.10, 0.53), 0.002, colour, "Brow", pattern="fur", tris=330)
    tl = []
    for s in (1, -1):
        end = P[-1] if s > 0 else P[0]
        for k, (ln, d, bend) in enumerate(((0.066, V(0.22 * s, -1, -0.32), (0.10 * s, 0.05, -0.12)),
                                           (0.048, V(0.40 * s, -1, -0.05), (0.12 * s, 0.02, -0.18)))):
            tl.append(cone(end + V(-0.004 * s, -0.006 - 0.006 * k, -0.008 - 0.01 * k), d, ln * (1.0 if s < 0 else 0.92), 0.014 - 0.003 * k,
                           bend=bend, n=5))
    ch.add_mesh("browtufts", join_meshes(tl), FROST, "Brow", pattern="fur")

    # the lid: hidden inside the bar at rest. Its top rows stay on Head where the bar's top was,
    # its bottom row rides the bar, so a dropped brow pulls a slate lid down over the domes' tops
    xs = np.linspace(-0.132, 0.132, 17)
    idx = [int(np.argmin(np.abs(P[:, 0] - x))) for x in xs]
    rows = [(V(0, 0.50, -0.55), 0.0), (V(0, 0.72, 0.12), 0.0), (V(0, 0.60, 0.32), 0.35), (V(0, 0.45, 0.45), 0.7), (V(0, 0.25, 0.55), 1.0)]
    G = np.array([[P[i] + off * rv[i] for off, _ in rows] for i in idx])
    lid = sheet_mesh(G, 0.004)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))
    tv = np.tile([t for _, t in rows], len(xs))

    def skin(pos):
        t = tv[tree.query(pos)[1]]
        return direct(rig, pos, [("Head", 1 - t), ("Brow", t)])
    ch.add_mesh("browlid", lid, lambda pos, nrm, side: SLATE * (0.95 + 0.08 * noise3(pos, 40, 5))[:, None], skin, pattern="fur")


# ---- cheek ruffs: four flame tufts a side sweeping back and down over the jaw seam -------------------

# On his left, in (z, y) on the cheek: root, the end of the body, the tip flick (dz, dy, out), the
# widest half-width and how far the middle bows out from the cheek. Unequal lengths and widths,
# fanned back-up, back, back-down (the longest, 0.20, at the lower rear) and down, rooted in one
# broad overlapping base so no gaps show between the roots, each drawn to a flicked point.
RUFF_TUFTS = [dict(root=(0.392, 1.903), end=(0.300, 1.912), tip=(-0.030, 0.024, 0.010), w=0.018, bow=0.016),
              dict(root=(0.402, 1.872), end=(0.262, 1.852), tip=(-0.034, 0.006, 0.026), w=0.027, bow=0.026),
              dict(root=(0.398, 1.840), end=(0.250, 1.742), tip=(-0.030, -0.030, 0.020), w=0.032, bow=0.030),
              dict(root=(0.384, 1.814), end=(0.352, 1.728), tip=(0.016, -0.022, 0.012), w=0.021, bow=0.018)]


def ruff_splines(s):
    out = []
    for k, t in enumerate(RUFF_TUFTS):
        (z0, y0), (z1, y1), (fz, fy, fx) = t["root"], t["end"], t["tip"]
        if s < 0:                                                           # not a mirror image
            z1, y1 = z1 - 0.010 * (k % 2), y1 - 0.008 * (k == 2)
            fy = fy + 0.006 * (k == 1)
        w = t["w"]
        a = V(s * (0.118 + 0.003 * k), y0, z0)
        b = V(s * (0.150 + 0.006 * k), y1, z1)
        mid = a + (b - a) * 0.45 + V(s * t["bow"], 0.004 * (1 - k), 0)
        tip = b + V(s * fx, fy, fz)
        ctrl = [a - (b - a) * 0.12 - V(s * 0.012, 0, 0), a, mid, b, tip]
        rads = [w * 0.8, w * 0.95, w, w * 0.42, 0.0012]
        P, (rad,) = spline(ctrl, 0.002, [rads])
        tt = np.linspace(0, 1, len(P))
        out.append((P, rad, tt))
    return out


def add_ruffs(ch):
    """Mutton chops: four flame tufts a side, rooted together in a broad base on the cheek behind
    the eye and licking back and down over the hidden jaw seam, dark at the roots and pale at the
    flicked tips, so they read as flames of fur."""
    from scipy.spatial import cKDTree
    for s, tag in ((1, "L"), (-1, "R")):
        sp = ruff_splines(s)
        flames = [sweep(P, V(s, 0.12, 0.06), rad * 0.55, rad) for P, rad, _ in sp]
        pts = np.vstack([P for P, _, _ in sp])
        tts = np.concatenate([tt for _, _, tt in sp])
        tree = cKDTree(pts)
        # one broad base of cheek fur, sunk into the cheek so it has no edge of its own
        pad = (V(s * 0.108, 1.853, 0.385), V(0.026, 0.060, 0.036), rot([1, 0, 0], 12))

        def f(p, flames=flames, pad=pad):
            d = ell(p, pad[0], pad[1], R=pad[2])
            # roots merge into one base; toward the tips the tongues part (sharper unions behind z 0.33)
            k = 0.004 + 0.012 * smoothstep(0.30, 0.37, p[:, 2])
            for t in flames:
                d = smin(d, t(p), k)
            return d + 0.0012 * noise3(p, 50, 4)

        def make_colour(tree, tts):
            def colour(pos, nrm):
                t = tts[tree.query(pos)[1]] + 0.08 * noise3(pos, 40, 9)
                c = mix(SOOT * 1.4, SLATE * 1.1, smoothstep(0.05, 0.25, t))
                c = mix(c, FROST * 0.9, smoothstep(0.32, 0.62, t))
                c = mix(c, FROST * 1.08, smoothstep(0.7, 0.95, t))
                return c * (0.95 + 0.08 * noise3(pos, 35, 7))[:, None]
            return colour
        colour = make_colour(tree, tts)
        lo = V(min(0.06 * s, 0.24 * s) - 0.01, 1.66, 0.18)
        hi = V(max(0.06 * s, 0.24 * s) + 0.01, 1.97, 0.45)
        ch.add(f"ruff{tag}", f, lo, hi, 0.0022, colour, "Head", pattern="fur", tris=320)


# ---- the maw wall: a dark membrane each side from the upper lip line to the jaw's edge -------------


def add_maw(ch, rig):
    """Folded flat inside the lips and the jaw when the mouth is shut, it fans open with the jaw
    (Head at its top edge, Jaw at its bottom), so the open mouth shows the #2A0E14 maw in profile
    instead of the background."""
    zs = np.linspace(0.27, 0.665, 12)
    nv = 4
    for s in (1, -1):
        G = np.zeros((len(zs), nv, 3))
        for i, z in enumerate(zs):
            x = s * (jaw_w(z) - 0.010)
            for j, v in enumerate(np.linspace(0, 1, nv)):
                y = seam_y(z) + 0.006 - 0.016 * v
                G[i, j] = KINK @ (V(x, y, z) - PIVOT) + PIVOT
        mesh = sheet_mesh(G, 0.003)
        from scipy.spatial import cKDTree
        tree = cKDTree(G.reshape(-1, 3))
        tv = np.tile(np.linspace(0, 1, nv), len(zs))

        def make_skin(tree, tv):
            return lambda pos: direct(rig, pos, [("Head", 1 - tv[tree.query(pos)[1]]), ("Jaw", tv[tree.query(pos)[1]])])
        skin = make_skin(tree, tv)
        ch.add_mesh("maw" + ("L" if s > 0 else "R"), mesh, MAW, skin, ao=0.5)


# ---- ears (on EarL / EarR): tall leaves, mauve inside, soot backs; the left notched and kinked ------


def ear_frame(side):
    y = ear_axis(side)
    fwd = normalize(rot([0, 1, 0], 38 * side) @ V(0, 0, 1))         # the cup faces forward and a little out
    x = normalize(np.cross(y, fwd))
    z = np.cross(x, y)
    return np.stack([x * side, y, z], 1)                            # columns: outward, along the ear, the cup's face


EAR_LEN = 0.315


def ear_width(y):
    """Half-width of the ear at height y above its pivot: a broad furred leaf, 14 cm across the
    root and about 2:1 long, the outer edge convex, drawn in to a slightly rounded tip (never the
    straight spike of a jackal's or a cartoon coyote's ear)."""
    t = np.clip(y / EAR_LEN, 0, 1)
    w = 0.070 * (1 - 0.50 * t) * np.sqrt(np.clip(1 - t ** 3.2, 0, 1)) * (1 + 0.16 * np.sin(np.pi * t))
    return np.where(y < 0.03, 0.070, np.maximum(w, 0.0025))


def ear_ragged(y, u, side):
    """How far the furred, broken edge pulls in at height y on edge u (-1 inner, +1 outer): tufts
    of fur 2-3 cm long, uneven, the tip itself left whole."""
    t = np.clip(y / EAR_LEN, 0, 1)
    period = 0.024 + 0.006 * np.sin(y * 31 + 1.3 * side + (u > 0))
    ph = (y / period + 0.37 * (u > 0) + 0.21 * side) % 1.0
    tooth = ph ** 1.7                                           # a sharp tuft tip, a scooped gap behind it
    amp = (0.004 + 0.007 * t) * smoothstep(0.04, 0.09, y) * smoothstep(0.98, 0.86, t)
    return amp * tooth


def ear_grid(side, nu=13, nv=41):
    """The ear as a cupped sheet in its own frame (x outward, y along from the pivot, z the cup's
    face), EAR_LEN above the pivot plus 3 cm buried in the crown."""
    u = np.linspace(-1, 1, nu)
    y = np.linspace(-0.03, EAR_LEN, nv)
    U, Y = np.meshgrid(u, y, indexing="ij")
    t = np.clip(Y / EAR_LEN, 0, 1)
    w = ear_width(Y)
    edge = np.abs(U) ** 3
    X = U * (w - edge * ear_ragged(Y, U, side)) + 0.014 * t * t   # the tip leans a little outward
    Z = -0.046 * (1 - U * U) * (1 - t) ** 0.6 * smoothstep(-0.03, 0.04, Y) + 0.016 * U * U * (1 - t)
    if side > 0:
        # the kinked, flopped tip: the top 8 cm fold forward and out by 55 degrees
        h = np.maximum(Y - 0.22, 0)
        ang = np.radians(55)
        Y2 = np.where(Y > 0.22, 0.22 + h * np.cos(ang) - Z * np.sin(ang), Y)
        Z2 = np.where(Y > 0.22, Z * np.cos(ang) + h * np.sin(ang), Z)
        X = X + 0.015 * h / 0.07
        Y, Z = Y2, Z2
    return np.stack([X, Y, Z], -1), U


def add_ears(ch):
    for side, tag in ((1, "L"), (-1, "R")):
        base = EAR_BASE * V(side, 1, 1)
        R = ear_frame(side)
        nu, nv = 13, 41
        G = ear_grid(side, nu, nv)[0]

        def keep(u, v, side=side):
            if side < 0:
                return np.ones(len(u), bool)
            # the flock's lug mark: two square notches, 2.5 cm, cut into the outer edge
            y = -0.03 + v * (EAR_LEN + 0.03)
            x = (u * 2 - 1)
            cut = np.zeros(len(u), bool)
            for yc in (0.11, 0.165):
                cut |= (np.abs(y - yc) < 0.0125) & (x * ear_width(y) > ear_width(y) - 0.025)
            return ~cut
        Gw = base + G.reshape(-1, 3) @ R.T
        Gw = Gw.reshape(G.shape)
        if side < 0:
            Gw = Gw[::-1]                                                     # keep the cup's face as the sheet's front

        def disp(pos, nrm, sd, R=R, base=base):
            q = (pos - base) @ R
            root = smoothstep(0.20, 0.0, q[:, 1])
            return np.where(sd < 0, 0.018 * root, 0.0)                     # a thick root behind the cup
        mesh = sheet_mesh(Gw, 0.010, keep=keep if side > 0 else None, disp=disp, tris=380)

        def colour(pos, nrm, sd, R=R, base=base, side=side):
            q = (pos - base) @ R
            w = ear_width(q[:, 1])
            inner = (sd > 0) & (np.abs(q[:, 0] - 0.014 * np.clip(q[:, 1] / EAR_LEN, 0, 1) ** 2) < w * 0.70) & (q[:, 1] > 0.025)
            pink = MAUVE * (0.82 + 0.2 * smoothstep(0.03, 0.20, q[:, 1]))[:, None]
            back = SOOT * (1.15 + 0.12 * noise3(pos, 30, 2))[:, None]
            c = np.where(inner[:, None], pink, back)
            # pale fur filling the lower cup, its upper edge licked into flames
            flame = 0.075 + 0.035 * np.abs(np.sin(q[:, 0] / np.maximum(w, 0.01) * 4.2 + 0.6)) + 0.006 * noise3(pos, 60, 4)
            fur = inner & (q[:, 1] < flame)
            c = np.where(fur[:, None], FROST * (0.95 + 0.1 * noise3(pos, 50, 3))[:, None], c)
            tip = smoothstep(0.21, 0.28, q[:, 1])                           # sooty tips on both faces
            return mix(c, SOOT * 0.9, tip * 0.8)
        ch.add_mesh(f"ear{tag}", mesh, colour, "Ear" + tag, pattern="fur")
        # two soft flat tufts of pale fur curling out of the cup over its inner edge
        cup = []
        for k, (x, ln, lean) in enumerate(((-0.45, 0.085, -0.55), (0.05, 0.07, -0.25))):
            b0 = base + R @ V(x * 0.05, 0.03 + 0.008 * k, -0.016)
            a1 = b0 + R @ V(lean * 0.03, ln * 0.55, 0.018)
            a2 = b0 + R @ V(lean * 0.07, ln, 0.04)
            Pq, (rq,) = spline([b0, a1, a2], 0.003, [[0.02, 0.016, 0.002]])
            cup.append(Pq), cup.append(rq)
        tufts = [sweep(cup[0], R[:, 2], cup[1] * 0.35, cup[1]), sweep(cup[2], R[:, 2], cup[3] * 0.35, cup[3])]
        box = np.array([base + R @ V(x, y, z) for x in (-0.09, 0.09) for y in (-0.03, 0.15) for z in (-0.07, 0.09)])
        lo, hi = box.min(0) - 0.01, box.max(0) + 0.01
        ch.add(f"earfur{tag}", lambda p, t=tufts: np.minimum(t[0](p), t[1](p)) + 0.001 * noise3(p, 80, 2), lo, hi, 0.0022,
               FROST * 1.02, "Ear" + tag, pattern="fur", tris=140)


# ---- the neck (mostly buried in the fleece collar) and the back dewlap roll ---------------------------


def fillet(a, b, k):
    """0..1: how deep in the fillet between fields a and b (blended with smin k) a point sits:
    the crease between two soft rolls."""
    return np.clip((np.minimum(a, b) - smin(a, b, k)) / (0.25 * k), 0, 1)


def neck_parts(p):
    neck = capsule(p, V(0, 1.68, 0.04), V(0, 1.86, 0.22), 0.135)
    throat = ell(p, V(0, 1.80, 0.33), V(0.10, 0.07, 0.10))
    roll = ell(p, V(0, 1.749, 0.440), V(0.092, 0.043, 0.106))                     # the back dewlap roll
    # fading back and up under the cheek ruffs
    side = np.minimum(ell(p, V(0.074, 1.778, 0.355), V(0.050, 0.040, 0.090)), ell(p, V(-0.074, 1.778, 0.355), V(0.050, 0.040, 0.090)))
    web = ell(p, V(0, 1.776, 0.480), V(0.070, 0.030, 0.090))                      # the fold up into the jaw's underside
    return neck, throat, roll, side, web


def neck_field(p):
    neck, throat, roll, side, web = neck_parts(p)
    d = smin(neck, throat, 0.04)
    d = smin(d, smin(roll, side, 0.03), 0.035)
    d = smin(d, web, 0.03)
    d = smax(d, seam(p) - 0.005, 0.01)
    return d + 0.002 * noise3(p, 30, 5)


def add_neck(ch, rig):
    f = neck_field

    def colour(pos, nrm):
        throat = smoothstep(0.18, 0.30, pos[:, 2]) * smoothstep(1.86, 1.80, pos[:, 1])
        neck, thr, roll, side, web = neck_parts(pos)
        # crease shading between the rolls, and where they tuck up under the jaw
        crease = np.maximum(np.maximum(fillet(roll, thr, 0.035), fillet(roll, side, 0.03)), smoothstep(0.012, 0.0, jaw_field(pos)))
        c = mix(SLATE, FROST * 0.98, throat) * (0.95 + 0.07 * noise3(pos, 20, 2))[:, None]
        return c * (1 - 0.30 * crease * throat)[:, None]

    def skin(pos):
        t = smoothstep(1.76, 1.88, pos[:, 1] + 0.3 * (pos[:, 2] - 0.15))
        return direct(rig, pos, [("Spine2", smoothstep(1.78, 1.70, pos[:, 1]) * 0.6), ("Neck", 1 - t), ("Head", t)])
    ch.add("neck", f, V(-0.18, 1.50, -0.12), V(0.18, 1.94, 0.62), 0.0045, colour, skin, pattern="fur", tris=360)
    # a throat tuft (frost) under the dewlaps, over the collar
    tuft = [cone(V(0.01 * k, 1.735, 0.40 - 0.01 * abs(k)), V(0.15 * k, -1, 0.5), 0.07 - 0.01 * abs(k), 0.022, bend=(0, 0, -0.2), n=5) for k in (-1, 0, 1)]
    ch.add_mesh("throattuft", join_meshes(tuft), FROST * 0.98, ["Neck", "Head"], pattern="fur")
