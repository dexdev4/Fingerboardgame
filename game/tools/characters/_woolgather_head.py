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
from characters._woolgather_common import (EAR_BASE, EYE_L, EYE_R, FROST, HINGE, MAUVE, MAW, MOON, NOSE, SCAR, SEAM_FRONT, SLATE, SOCKET,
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
    """Half-width of the muzzle: 0.08 at the root to 0.055 at the nose."""
    return np.interp(z, [0.40, STOP_Z, 0.78, 0.84], [0.095, 0.08, 0.055, 0.05])


# ---- the eyes ---------------------------------------------------------------------------------------


def eye(side):
    """side -1 = his right (8 cm, the full moon), +1 = his left (6.4 cm, half lidded). Returns
    (base centre, axis, sphere centre, sphere radius, base radius)."""
    c = EYE_R if side < 0 else EYE_L
    a = 0.040 if side < 0 else 0.032
    h = 0.02
    r = (a * a + h * h) / (2 * h)
    axis = normalize(rot([0, 1, 0], 15 * side) @ rot([1, 0, 0], 3) @ V(0, 0, 1))
    base = c + axis * 0.012
    apex = base + axis * h
    return base, axis, apex - axis * r, r, a


def socket_field(p):
    d = np.full(len(p), 1.0)
    for s in (1, -1):
        base, axis, C, r, a = eye(s)
        d = np.minimum(d, ell(p, base - axis * 0.004, V(a + 0.012, a + 0.012, 0.022), R=np.stack([np.cross(V(0, 1, 0), axis), V(0, 1, 0), axis], 1)))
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
    yc = top - 0.06
    # a rounded box section: flat-ish top, rounded sides
    sx = np.abs(q[:, 0]) / w
    sy = (q[:, 1] - yc) / 0.065
    e = (np.maximum(sx, 0) ** 3.2 + np.abs(sy) ** 3.2) ** (1 / 3.2) - 1
    d = e * np.minimum(w, 0.065) * 0.9
    d = smax(d, z - 0.785, 0.03)
    d = smax(d, (STOP_Z - 0.10) - z, 0.02)
    return d


def nose_field(p):
    q = muzzle_local(p)
    d = ell(q, V(0, 1.845, 0.770), V(0.042, 0.033, 0.036))
    d = smin(d, ell(q, V(0, 1.826, 0.786), V(0.037, 0.024, 0.03)), 0.015)            # the drip, fuller below
    d = smin(d, sd_round_cone(q, V(0, 1.86, 0.74), V(0, 1.868, 0.70), 0.03, 0.02), 0.02)
    return d


def nostrils(p):
    q = muzzle_local(p)
    d = np.full(len(p), 1.0)
    for s in (1, -1):
        d = np.minimum(d, ell(q, V(0.017 * s, 1.828, 0.812), V(0.010, 0.0065, 0.012), R=rot([0, 0, 1], 25 * s)))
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
    cut = -seam(p) - 0.024 * lip_mask(p)
    behind = smoothstep(HINGE[2] + 0.02, HINGE[2] - 0.04, p[:, 2])
    d = smax(d, cut - behind * 0.2, 0.005)
    d = smax(d, -socket_field(p), 0.008)
    return d + 0.0015 * noise3(p, 45, 3)


def head_colour(pos, nrm):
    q = muzzle_local(pos)
    muz = smoothstep(STOP_Z - 0.02, STOP_Z + 0.04, q[:, 2])
    chops = smoothstep(1.90, 1.84, pos[:, 1]) * smoothstep(0.30, 0.40, pos[:, 2])
    c = mix(SLATE, FROST, np.maximum(muz, chops)) * (0.94 + 0.07 * noise3(pos, 20, 6))[:, None]
    palate = (seam(pos) < 0.004) & (np.sum(nrm * SEAM_N, 1) < -0.5) & (lip_mask(pos) < 0.5)
    inner_lip = (lip_mask(pos) > 0.5) & (seam(pos) < -0.006)
    c = np.where((palate | inner_lip & (np.abs(q[:, 0]) < muzzle_w(q[:, 2]) - 0.02))[:, None], MAW, c)
    return c


def upper_teeth():
    """A portcullis of six narrow upper teeth a side, uneven, one gap; his right canine 5 cm,
    splayed 15 degrees forward."""
    teeth = []
    zs = [0.738, 0.728, 0.708, 0.684, 0.652, 0.612]
    for s in (1, -1):
        lens = [0.018, 0.024, 0.042, 0.017, 0.028, 0.021] if s > 0 else [0.02, 0.017, 0.05, 0.025, 0.016, 0.026]
        for k, z in enumerate(zs):
            if s > 0 and k == 3:
                continue                                    # the gap
            w = muzzle_w(z)
            x = s * (0.014 + 0.011 * k if k < 2 else w - 0.022)
            y = SEAM_FRONT[1] + (SEAM_FRONT[2] - z) * (-SEAM_D[1] / SEAM_D[2]) - 0.014
            base = KINK @ (V(x, y, z) - PIVOT) + PIVOT
            r0 = 0.0042 if k != 2 else 0.006
            d = V(0.12 * s * (k > 1), -1, 0.06 + 0.04 * np.sin(k * 2.1 + s))
            if s < 0 and k == 2:
                d = rot([1, 0, 0], -15) @ V(-0.08, -1, 0)                  # the right canine splays forward
            teeth.append(cone(base + V(0, 0.012, 0), d, lens[k] + 0.012, r0, bend=(0, 0, 0.04), n=4, seg=5, power=0.9))
    return join_meshes(teeth)


def add_head(ch, rig):
    lo, hi = V(-0.20, 1.70, 0.12), V(0.20, 2.10, 0.86)
    ch.add("head", upper_field, lo, hi, 0.0028, head_colour, "Head", pattern="fur", tris=1900, inside=socket_field)
    ch.add("nose", nose_field, V(-0.09, 1.76, 0.64), V(0.07, 1.92, 0.88), 0.002, NOSE, "Head", mat="gloss", tris=240,
           inside=nostrils)
    ch.add_mesh("teeth", upper_teeth(), lambda pos, nrm: TOOTH * (0.94 + 0.08 * noise3(pos, 90, 2))[:, None], "Head")
    add_eyes(ch)
    add_brow(ch)
    add_ruffs(ch)
    add_ears(ch)
    add_jaw(ch, rig)
    add_neck(ch, rig)


# ---- the lower jaw (on Jaw): narrower than the lips, no chin, two dewlap rolls ----------------------


def jaw_shape(p):
    q = muzzle_local(p)
    z = q[:, 2]
    wj = np.interp(z, [0.26, 0.40, 0.50, 0.70, 0.76], [0.115, 0.105, 0.064, 0.036, 0.03])
    yb = SEAM_FRONT[1] + (SEAM_FRONT[2] - z) * (-SEAM_D[1] / SEAM_D[2])            # the seam's height at z
    depth = np.interp(z, [0.26, 0.40, 0.55, 0.72], [0.10, 0.08, 0.05, 0.038])
    sx = np.abs(q[:, 0]) / wj
    sy = (q[:, 1] - (yb - depth / 2)) / (depth / 2)
    e = (sx ** 2.6 + np.abs(sy) ** 2.6) ** (1 / 2.6) - 1
    d = e * np.minimum(wj, depth / 2) * 0.85
    d = smax(d, z - JAW_FRONT, 0.03)
    d = smax(d, (HINGE[2] - 0.03) - z, 0.03)
    return d


def jaw_field(p):
    d = jaw_shape(p)
    d = smin(d, ell(p, V(0, 1.722, 0.60), V(0.062, 0.03, 0.10)), 0.03)                # the front dewlap roll
    d = smax(d, seam(p) + 0.003, 0.004)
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
    slab = np.abs(q[:, 1] - (yb - 0.012)) - 0.009
    outline = np.sqrt((q[:, 0] / 0.048) ** 2 + ((q[:, 2] - 0.53) / 0.16) ** 2) - 1
    d = smax(slab, outline * 0.045, 0.008)
    return d


def add_jaw(ch, rig):
    def colour(pos, nrm):
        c = FROST * (0.94 + 0.07 * noise3(pos, 22, 4))[:, None]
        top = (seam(pos) > -0.012) & (np.sum(nrm * SEAM_N, 1) > 0.4)
        return np.where(top[:, None], MAW, c)
    ch.add("jaw", jaw_field, V(-0.15, 1.66, 0.18), V(0.15, 1.90, 0.78), 0.003, colour, "Jaw", pattern="fur", tris=560)
    ch.add("jawteeth", lower_teeth_field, V(-0.12, 1.74, 0.36), V(0.12, 1.92, 0.76), 0.0022, TOOTH, "Jaw", tris=260)
    ch.add("tongue", tongue_field, V(-0.08, 1.73, 0.33), V(0.08, 1.90, 0.73), 0.0042, TONGUE, "Jaw", mat="gloss", tris=180)


# ---- eyes: glowing domes in black lid rings, pupils, the left's drooping lid, the halo -------------


def add_eyes(ch):
    for s, tag in ((-1, "R"), (1, "L")):
        base, axis, C, r, a = eye(s)
        dome = lambda p, base=base, axis=axis, C=C, r=r: smax(sphere(p, C, r), (base - axis * 0.004 - p) @ axis, 0.002)   # noqa: E731
        box = (base - 0.06, base + 0.06)
        ch.add(f"eye{tag}", dome, *box, 0.0028, MOON, "Head", mat="glow", glow="eyes", tris=190, ao=0)
        ring = lambda p, base=base, axis=axis, a=a: torus(p, base + axis * 0.002, a + 0.002, 0.0065, axis)   # noqa: E731
        ch.add(f"lid{tag}", ring, *box, 0.0016, SOCKET, "Head", mat="gloss", tris=160)
        # the pupil: 9 mm, gloss black, fixed, aimed a little down
        n = normalize(axis + V(0, -0.32, 0))
        pc = C + n * (r + 0.0005)
        ch.add(f"pupil{tag}", lambda p, pc=pc, n=n: ell(p, pc, V(0.0048, 0.0048, 0.0022), R=np.stack([np.cross(V(0, 1, 0), n), np.cross(n, np.cross(V(0, 1, 0), n)), n], 1)),
               pc - 0.01, pc + 0.01, 0.0009, SOCKET, "Head", mat="gloss", tris=60)
        # the halo ring (the stress-scale fallback and the Lull), at 35% of the glow colour
        halo = lambda p, base=base, axis=axis, a=a: torus(p, base - axis * 0.002, a + 0.0125, 0.0035, axis)   # noqa: E731
        ch.add(f"halo{tag}", halo, *box, 0.0014, MOON * 0.35, "Head", mat="glow", glow="halo", tris=90, ao=0)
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


# ---- the brow bar (on Brow) -------------------------------------------------------------------------


def brow_path():
    """One curved bar across both eyes, raised in the middle (worried), its ends dropping past the eyes."""
    xs = np.linspace(-0.155, 0.155, 15)
    pts = []
    for x in xs:
        u = abs(x) / 0.155
        y = 2.002 + 0.030 * (1 - u ** 1.25) - 0.012 * smoothstep(0.75, 1.0, u)
        z = 0.470 - 0.95 * x * x - 0.03 * smoothstep(0.7, 1.0, u)
        pts.append(V(x, y, z))
    return np.array(pts)


def add_brow(ch):
    """One shaggy bar of pale fur, 5 cm thick, notched over each eye's outer half; its outer ends
    trail 6 cm tufts downward."""
    path = brow_path()
    P, (rv,) = spline(path, 0.002, [np.interp(np.abs(path[:, 0]), [0, 0.09, 0.155], [0.026, 0.023, 0.016])])
    U = normalize(np.stack([np.zeros(len(P)), np.ones(len(P)), np.full(len(P), 0.3)], 1))
    bar = sweep(P, U, rv, rv * 0.9)
    # a few shallow locks lying back over the top, so the bar is fur and not a band
    locks = []
    for x, lean in ((-0.10, -1), (-0.035, -0.4), (0.03, 0.4), (0.095, 1)):
        i = int(np.argmin(np.abs(P[:, 0] - x)))
        base = P[i] + V(0, rv[i] * 0.45, 0.004)
        Q, (r2,) = spline([base, base + V(lean * 0.010, 0.012, -0.022), base + V(lean * 0.018, 0.010, -0.045)],
                          0.002, [[0.017, 0.012, 0.002]])
        locks.append(sweep(Q, V(0, 1, 0.2), r2 * 0.45, r2))

    def f(p):
        d = bar(p)
        for t in locks:
            d = smin(d, t(p), 0.010)
        for s in (1, -1):
            base, axis, C, r, a = eye(s)
            outer = base + V(s * a * 0.6, a * 0.5, 0.012)
            d = smax(d, -ell(p, outer, V(a * 0.55, a * 0.62, 0.06)), 0.007)          # the notch over the outer half
        # a ragged lower edge: shallow dips between locks of hair
        d = d + 0.0035 * np.clip(tri_wave(p[:, 0] * 38 + 0.3) - 0.2, 0, 1) * smoothstep(2.0, 1.985, p[:, 1])
        return d + 0.0025 * noise3(p, 34, 9)

    def colour(pos, nrm):
        return FROST * ((1.04 + 0.06 * noise3(pos, 30, 3)) * (0.86 + 0.14 * np.clip(nrm[:, 1] + 0.4, 0, 1)))[:, None]
    ch.add("brow", f, V(-0.2, 1.93, 0.36), V(0.2, 2.08, 0.53), 0.002, colour, "Brow", pattern="fur", tris=330)
    tl = []
    for s in (1, -1):
        end = path[0 if s < 0 else -1]
        tl.append(cone(end + V(-0.004 * s, -0.008, -0.01), V(0.3 * s, -1, -0.2), 0.065, 0.014, bend=(0.12 * s, 0.05, -0.15), n=5))
    ch.add_mesh("browtufts", join_meshes(tl), FROST, "Brow", pattern="fur")


# ---- cheek ruffs: four flame tufts a side sweeping back and down over the jaw seam -------------------


def add_ruffs(ch):
    """Mutton chops: four broad, flat flame tufts a side, shingled over a pad of cheek fur, all
    licking back and down over the hidden jaw seam toward the ear."""
    # (start, end) on his left as (z, y); the flames overlap like shingles
    TUFTS = [((0.400, 1.900), (0.215, 1.872)), ((0.408, 1.868), (0.200, 1.818)),
             ((0.410, 1.838), (0.212, 1.768)), ((0.398, 1.810), (0.250, 1.722))]
    for s, tag in ((1, "L"), (-1, "R")):
        flames = []
        for k, ((z0, y0), (z1, y1)) in enumerate(TUFTS):
            if s < 0:
                z1, y1 = z1 - 0.010 * (k % 2), y1 - 0.010 * (k == 2)           # not a mirror image
            a = V(s * (0.128 + 0.003 * k), y0, z0)
            b = V(s * (0.168 + 0.006 * k), y1, z1)
            m = a + (b - a) * 0.45 + V(s * 0.016, 0.010, 0)                    # every flame arcs the same way
            P, (rad,) = spline([a + (a - b) * 0.12, a, m, b], 0.002, [[0.018, 0.022, 0.017, 0.0015]])
            flames.append(sweep(P, V(s, 0.15, 0.1), rad * 0.42, rad))
        pad = (V(s * 0.124, 1.848, 0.352), V(0.030, 0.062, 0.070))

        def f(p, flames=flames, pad=pad):
            d = ell(p, pad[0], pad[1])
            for t in flames:
                d = smin(d, t(p), 0.012)
            return d + 0.0016 * noise3(p, 45, 4)

        def colour(pos, nrm):
            root = smoothstep(0.33, 0.41, pos[:, 2])
            return mix(FROST * 1.05, FROST * 0.78, root) * (0.95 + 0.08 * noise3(pos, 35, 7))[:, None]
        lo = V(min(0.06 * s, 0.24 * s) - 0.01, 1.68, 0.16)
        hi = V(max(0.06 * s, 0.24 * s) + 0.01, 1.95, 0.46)
        ch.add(f"ruff{tag}", f, lo, hi, 0.0026, colour, "Head", pattern="fur", tris=240)


# ---- ears (on EarL / EarR): tall leaves, mauve inside, soot backs; the left notched and kinked ------


def ear_frame(side):
    y = ear_axis(side)
    fwd = normalize(rot([0, 1, 0], 22 * side) @ V(0, 0, 1))         # the cup faces forward and a little out
    x = normalize(np.cross(y, fwd))
    z = np.cross(x, y)
    return np.stack([x * side, y, z], 1)                            # columns: outward, along the ear, the cup's face


def ear_local(q, side):
    """The ear in its own frame: q[:,0] outward, q[:,1] along the ear (0 at the pivot), q[:,2] the
    cup's face. 0.32 long from the pivot (2 cm buried), 0.10 wide."""
    if side > 0:
        # the kinked, flopped tip: the top 7 cm fold forward and out
        k = smoothstep(0.235, 0.26, q[:, 1])
        ang = np.radians(55) * k
        c, s_ = np.cos(ang), np.sin(ang)
        h = q[:, 1] - 0.245
        y2 = 0.245 + h * c - q[:, 2] * s_ * (h > 0)
        z2 = q[:, 2] * c + h * s_ * (h > 0)
        q = np.stack([q[:, 0], np.where(h > 0, y2, q[:, 1]), np.where(h > 0, z2, q[:, 2])], 1)
    t = np.clip(q[:, 1] / 0.32, 0, 1)
    w = 0.05 * np.clip(1.15 * np.sin(np.pi * np.clip(t, 0.0, 1.0) ** 0.62), 0.08, 1.0)
    w = np.where(q[:, 1] < 0.04, 0.045, w)
    th = 0.024 * (1 - 0.6 * t) + 0.004
    e = np.sqrt((q[:, 0] / w) ** 2 + ((q[:, 1] - 0.155) / 0.175) ** 2) - 1
    d = np.maximum(e * np.minimum(w, 0.05), np.abs(q[:, 2]) - th)
    stem = np.maximum(np.maximum(np.abs(q[:, 0]) - 0.04, np.abs(q[:, 2]) - 0.024), np.abs(q[:, 1] + 0.02) - 0.05)
    d = smin(d, stem, 0.01)                                         # rooted deep in the crown
    cup = np.sqrt((q[:, 0] / (w * 0.72)) ** 2 + ((q[:, 1] - 0.15) / 0.14) ** 2) - 1
    d = smax(d, -(np.maximum(cup * 0.035, -(q[:, 2] - 0.004))), 0.005)
    if side > 0:
        # the flock's lug mark: two square notches, 2.5 cm, cut into the outer edge
        for yc in (0.13, 0.19):
            nb = np.maximum(np.abs(q[:, 1] - yc) - 0.0125, np.abs(q[:, 0] - w) - 0.024)
            d = smax(d, -nb, 0.003)
    return d * 0.85


def ear_width(y):
    t = np.clip(y / 0.32, 0, 1)
    w = 0.05 * np.clip(1.15 * np.sin(np.pi * t ** 0.62), 0.06, 1.0)
    return np.where(y < 0.04, 0.045, w)


def ear_grid(side, nu=13, nv=25):
    """The ear as a cupped sheet in its own frame (x outward, y along from the pivot, z the cup's
    face), 0.33 long above the pivot plus 3 cm buried in the crown."""
    u = np.linspace(-1, 1, nu)
    y = np.linspace(-0.03, 0.33, nv)
    U, Y = np.meshgrid(u, y, indexing="ij")
    w = ear_width(Y)
    X = U * w
    Z = -0.03 * (1 - U * U) * np.sin(np.pi * np.clip(Y / 0.30, 0, 1)) + 0.01 * U * U
    if side > 0:
        # the kinked, flopped tip: the top 7 cm fold forward and out by 55 degrees
        h = np.maximum(Y - 0.25, 0)
        ang = np.radians(55)
        Y2 = np.where(Y > 0.25, 0.25 + h * np.cos(ang) - Z * np.sin(ang), Y)
        Z2 = np.where(Y > 0.25, Z * np.cos(ang) + h * np.sin(ang), Z)
        X = X + 0.012 * h / 0.08
        Y, Z = Y2, Z2
    return np.stack([X, Y, Z], -1), U


def add_ears(ch):
    for side, tag in ((1, "L"), (-1, "R")):
        base = EAR_BASE * V(side, 1, 1)
        R = ear_frame(side)
        nu, nv = 13, 25
        G, U = ear_grid(side, nu, nv)[0], np.linspace(-1, 1, nu)
        ys = np.linspace(-0.03, 0.33, nv)

        def keep(u, v, side=side):
            if side < 0:
                return np.ones(len(u), bool)
            # the flock's lug mark: two square notches, 2.5 cm, cut into the outer edge
            y = -0.03 + v * 0.36
            x = (u * 2 - 1)
            cut = np.zeros(len(u), bool)
            for yc in (0.13, 0.19):
                cut |= (np.abs(y - yc) < 0.0125) & (x * ear_width(y) > ear_width(y) - 0.024)
            return ~cut
        Gw = base + G.reshape(-1, 3) @ R.T
        Gw = Gw.reshape(G.shape)
        if side < 0:
            Gw = Gw[::-1]                                                     # keep the cup's face as the sheet's front
        mesh = sheet_mesh(Gw, 0.012, keep=keep if side > 0 else None, tris=290)

        def colour(pos, nrm, sd, R=R, base=base, side=side):
            q = (pos - base) @ R
            inner = (sd > 0) & (np.abs(q[:, 0]) < ear_width(q[:, 1]) * 0.78) & (q[:, 1] > 0.03)
            pink = MAUVE * (0.88 + 0.14 * smoothstep(0.05, 0.25, q[:, 1]))[:, None]
            return np.where(inner[:, None], pink, SOOT * (1.1 + 0.1 * noise3(pos, 30, 2))[:, None])
        ch.add_mesh(f"ear{tag}", mesh, colour, "Ear" + tag, pattern="fur")


# ---- the neck (mostly buried in the fleece collar) and the back dewlap roll ---------------------------


def add_neck(ch, rig):
    def f(p):
        d = capsule(p, V(0, 1.68, 0.04), V(0, 1.86, 0.22), 0.135)
        d = smin(d, ell(p, V(0, 1.752, 0.43), V(0.085, 0.04, 0.10)), 0.035)               # the back dewlap roll
        d = smin(d, ell(p, V(0, 1.80, 0.33), V(0.10, 0.07, 0.10)), 0.04)                   # the throat
        d = smax(d, seam(p) - 0.005, 0.01)
        return d + 0.002 * noise3(p, 30, 5)

    def colour(pos, nrm):
        throat = smoothstep(0.18, 0.30, pos[:, 2]) * smoothstep(1.86, 1.80, pos[:, 1])
        return mix(SLATE, FROST, throat) * (0.94 + 0.07 * noise3(pos, 20, 2))[:, None]

    def skin(pos):
        t = smoothstep(1.76, 1.88, pos[:, 1] + 0.3 * (pos[:, 2] - 0.15))
        return direct(rig, pos, [("Spine2", smoothstep(1.78, 1.70, pos[:, 1]) * 0.6), ("Neck", 1 - t), ("Head", t)])
    ch.add("neck", f, V(-0.18, 1.50, -0.12), V(0.18, 1.94, 0.56), 0.0045, colour, skin, pattern="fur", tris=360)
    # a throat tuft (frost) under the dewlaps, over the collar
    tuft = [cone(V(0.01 * k, 1.735, 0.40 - 0.01 * abs(k)), V(0.15 * k, -1, 0.5), 0.07 - 0.01 * abs(k), 0.022, bend=(0, 0, -0.2), n=5) for k in (-1, 0, 1)]
    ch.add_mesh("throattuft", join_meshes(tuft), FROST * 0.98, ["Neck", "Head"], pattern="fur")
