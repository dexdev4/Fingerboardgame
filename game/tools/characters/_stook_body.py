"""Stook's bare bones (every piece rigid, 1.6-2x real thickness), his hands and boots, and the
Hearth-end: the candle in a tin cup wired behind the sternum, its flame and the straw nest.

Positions are in the rig's rest (sculpting) space. Limbs are sculpted on the left and mirrored.
"""

import numpy as np

from sculpt import (box, capsule, ell, hexcol, join_meshes, mix, noise3, rot, sd_round_cone, smax, smin, smoothstep,
                    sphere, spline, sweep, torus, tube_mesh, warp_noise)

V = lambda *a: np.array(a, float)  # noqa: E731

BONE = hexcol("#DED4B8")
SMOKE = hexcol("#8E8468")
HOLE = hexcol("#0E0B0A")
BOOT = hexcol("#2B211C")
MUD = hexcol("#4B3F30")
TIN = hexcol("#6F6A5E")
RUST = hexcol("#7A553A")
WAX = hexcol("#E8DCAE")
WAX_LIT = hexcol("#F5E6BE")
FLAME = hexcol("#FFF3D6")
ROOT = hexcol("#6FD3FF")
STRAW = hexcol("#C9A44C")
STRAW_DEEP = hexcol("#86651F")
HEMP = hexcol("#A08C5F")
OAT = hexcol("#A39066")
LINING = hexcol("#33403C")


SOOT = hexcol("#3E382D")
SCORCH = hexcol("#4A3A22")


def bone_colour(pos, nrm):
    return BONE * (1 + 0.035 * noise3(pos, 30, 1) + 0.02 * noise3(pos, 110, 2))[:, None]


def rib_colour(pos, nrm):
    """The ribcage: clean bone outside, but forty-one years of candle smoke have stained the inside
    of the cage. Faces turned into the cage, the back ribs and the thoracic spine go smoked
    (#8E8468) to soot, deepest above the wick, so the flame burns on a dark field and is not
    white on bone. The sternum's front and the outsides of the front ribs stay pale."""
    c = bone_colour(pos, nrm)
    x, y, z = pos[:, 0], pos[:, 1], pos[:, 2]
    radial = np.stack([x, np.zeros(len(pos)), z - 0.02], 1)
    radial = radial / np.maximum(np.linalg.norm(radial, axis=1), 1e-6)[:, None]
    inner = smoothstep(-0.2, 0.5, -np.sum(nrm * radial, 1))
    back = smoothstep(0.04, -0.05, z)
    rise = smoothstep(1.12, 1.22, y)
    spine = smoothstep(0.034, 0.018, np.abs(x)) * smoothstep(-0.035, -0.05, z)
    blot = 0.85 + 0.3 * noise3(pos, 45, 23)
    w = np.clip(np.maximum(inner * (0.65 + 0.35 * back), back * 0.5) * (0.6 + 0.4 * rise) * blot, 0, 1)
    c = mix(c, SMOKE, np.maximum(w, spine))
    deep = np.clip(np.maximum(inner * (0.35 + 0.65 * back) * rise, spine * (0.6 + 0.4 * rise)) * blot, 0, 1)
    return mix(c, SOOT, 0.85 * deep)


def cage_inside(p):
    """The back of the cage's hollow, behind the wick: its walls (the back ribs and the spine) go
    dark in the occlusion too, so the flame always has a dark field behind it."""
    d = ell(p, V(0, 1.225, 0.005), [0.15, 0.16, 0.125])
    return np.maximum(d, (p[:, 2] - 0.0) * 0.6) * 0.5


# ---- neck, ribcage, spine, pelvis ----------------------------------------------------------------
def neck_beads(rig):
    a, b = rig.J[rig.i["Neck"]], rig.J[rig.i["Head"]]
    ax = (b - a) / np.linalg.norm(b - a)
    L = np.linalg.norm(b - a)
    cs = [a + ax * (0.0225 + k * 0.05) * L / 0.195 for k in range(4)]

    def f(p):
        d = np.full(len(p), 1e9)
        for k, c in enumerate(cs):
            q = p - c
            h = q @ ax
            rho = np.linalg.norm(q - h[:, None] * ax, axis=1)
            # a barrel 4.5 cm across, 4.5 cm long, with a waist groove; the top one a little smaller
            r = 0.0225 - 0.002 * (k == 3)
            bead = np.hypot(np.maximum(rho - r + 0.008, 0), np.maximum(np.abs(h) - 0.0225 + 0.008, 0)) - 0.008
            bead = smax(bead, -torus(p, c, r + 0.001, 0.0028, ax), 0.002)
            spine = ell(p, c + V(0, 0, -0.024), [0.006, 0.012, 0.012])                  # a stub of spinous process
            d = np.minimum(d, smin(bead, spine, 0.006))
        return d
    return f, a - 0.05, b + 0.05


def rib_hoops():
    """Six hoops a side round the cage: 2 cm thick with 2.2 cm gaps, drooping toward the sternum."""
    A = [0.086, 0.106, 0.119, 0.125, 0.123, 0.114]
    B = [0.07, 0.082, 0.09, 0.095, 0.094, 0.088]
    out = []
    for i in range(6):
        y0 = 1.32 - i * 0.042                     # a gap lines up with the flame's bulb, in front and in profile
        phi = np.linspace(-np.pi + 0.18, np.pi - 0.18, 160) if i < 5 else np.linspace(0.42, np.pi - 0.18, 80)
        pts = np.stack([A[i] * np.sin(phi), y0 - 0.02 * (1 + np.cos(phi)) / 2, 0.02 + B[i] * np.cos(phi)], 1)
        out.append(sweep(pts, V(0, 1, 0), 0.0095, 0.0068))
        if i == 5:
            out.append(sweep(pts * V(-1, 1, 1), V(0, 1, 0), 0.0095, 0.0068))
    return out


HOOPS = rib_hoops()
_KEEL = sweep(np.stack([np.zeros(40), np.linspace(1.32, 1.15, 40), np.full(40, 0.116)], 1), V(1, 0, 0), 0.004, 0.007)


def ribcage(p):
    d = np.full(len(p), 1e9)
    for h in HOOPS:
        d = np.minimum(d, h(p))
    # the thoracic spine behind: a string of vertebrae the hoops hang from
    for k in range(7):
        c = V(0, 1.115 + k * 0.036, -0.066)
        d = smin(d, ell(p, c, [0.019, 0.017, 0.017]), 0.006)
        d = smin(d, ell(p, c + V(0, -0.004, -0.02), [0.006, 0.012, 0.012]), 0.004)
    # the keel sternum: narrow side to side (2.2 cm, a little wider at the top) and deep front to
    # back, so it hides as little of the flame behind it as it can
    keel = sd_round_cone(p, V(0, 1.33, 0.098), V(0, 1.14, 0.104), 0.017, 0.011)
    keel = smax(keel, np.abs(p[:, 2] - 0.102) - 0.012 - 0.01 * smoothstep(0.0, 0.02, -np.abs(p[:, 0]) + 0.02), 0.004)
    keel = smax(keel, np.abs(p[:, 0]) - 0.011 - 0.004 * smoothstep(1.29, 1.33, p[:, 1]), 0.004)
    keel = smin(keel, _KEEL(p), 0.006)
    d = smin(d, keel, 0.006)
    return d + 0.0008 * noise3(p, 60, 21)


def lumbar(k):
    c = V(0, 1.0 + 0.032 * k, -0.046)

    def f(p):
        d = ell(p, c, [0.025, 0.021, 0.021])
        d = smin(d, ell(p, c + V(0, 0, -0.022), [0.007, 0.012, 0.012]), 0.005)
        return smin(d, ell(p, c, [0.034, 0.006, 0.008]), 0.006)                          # side processes
    return f, c - 0.05, c + 0.05


_PUBIS = sweep(spline([V(0.07, 0.895, 0.0), V(0.04, 0.875, 0.04), V(0, 0.87, 0.05), V(-0.04, 0.875, 0.04), V(-0.07, 0.895, 0.0)],
                      0.002)[0], V(0, 1, 0), 0.012, 0.008)


def pelvis(p):
    d = np.full(len(p), 1e9)
    for s in (1, -1):
        R = rot([0, 1, 0], 35 * s) @ rot([1, 0, 0], -12)
        d = smin(d, ell(p, V(0.068 * s, 0.95, -0.012), [0.046, 0.042, 0.011], R), 0.01)   # iliac blades
        d = smin(d, sphere(p, V(0.07 * s, 0.91, 0.0), 0.026), 0.01)                          # hip sockets
    d = smin(d, ell(p, V(0, 0.935, -0.05), [0.032, 0.048, 0.016], rot([1, 0, 0], 15)), 0.01)  # sacrum
    d = smin(d, _PUBIS(p), 0.01)                                                           # pubic arch
    return d


def clavicle(p):
    return sd_round_cone(p, V(0.022, 1.336, 0.092), V(0.17, 1.352, -0.028), 0.011, 0.014)


# ---- arms and hands --------------------------------------------------------------------------------
def forearm_local(q, thin=1.0):
    """The fused forearm in its bone's frame (x along the arm): one flattened bone 5.0 x 2.5 cm with a
    groove where the two bones would part, a 7 cm elbow knob and a knobbly wrist."""
    x = q[:, 0]
    t = np.clip(x / 0.32, 0, 1)
    rz = 0.025 * (1 + 0.15 * smoothstep(0.7, 1.0, t) - 0.1 * np.sin(np.pi * t)) * (1 - (1 - thin) * np.sin(np.pi * t))
    ry = 0.0125 * (1 + 0.1 * smoothstep(0.7, 1.0, t)) * (1 - (1 - thin) * np.sin(np.pi * t))
    shaft = (np.sqrt((q[:, 1] / ry) ** 2 + (q[:, 2] / rz) ** 2) - 1) * np.minimum(ry, rz)
    shaft = smax(shaft, smax(-x + 0.01, x - 0.31, 0.01), 0.01)
    groove = np.hypot(np.abs(q[:, 1]) - ry, q[:, 2] - 0.002) - 0.0028
    shaft = smax(shaft, -groove, 0.002)
    d = smin(shaft, ell(q, V(0.0, 0.0, -0.008), [0.03, 0.03, 0.035]), 0.014)            # elbow knob
    d = smin(d, ell(q, V(0.305, 0.0, 0.0), [0.018, 0.016, 0.03]), 0.01)                 # wrist knob
    return d


def humerus_end_local(q):
    return smin(capsule(q, V(0.2, 0, 0), V(0.29, 0, 0), 0.016), ell(q, V(0.3, 0, -0.004), [0.018, 0.02, 0.03]), 0.01)


def _finger_chain(pts, r=0.01):
    P, _ = spline(pts, 0.002)
    return sweep(P, V(0, 1, 0), np.full(len(P), r * 0.95), np.full(len(P), r))


def hand_left_local(q):
    """The left hand, half-fanned: a block palm 8.5 cm wide, four 2 cm fingers with 2.4 cm ball
    knuckles, and a thumb. Bone frame: x along the arm, -y the palm, +z the thumb."""
    d = box(q, V(0.045, 0.0, 0.0), [0.046, 0.0155, 0.0425], r=0.012)
    d = smin(d, ell(q, V(0.006, 0.0, 0.0), [0.016, 0.017, 0.035]), 0.01)                  # wrist bones
    for k, (z, spread, curl, ln) in enumerate(((0.031, 11, 18, 1.0), (0.0105, 4, 24, 1.06), (-0.0105, -3, 30, 1.02), (-0.031, -10, 38, 0.86))):
        k0 = V(0.093, 0.002, z)
        d = smin(d, sphere(q, k0, 0.012), 0.005)                                            # ball knuckle
        R = rot([0, 1, 0], spread)
        a = np.radians(curl)
        seg1 = R @ V(np.cos(a * 0.5), -np.sin(a * 0.5), 0) * 0.05 * ln
        seg2 = R @ V(np.cos(a * 1.4), -np.sin(a * 1.4), 0) * 0.042 * ln
        p1 = k0 + seg1
        p2 = p1 + seg2
        f = smin(capsule(q, k0, p1, 0.0098), capsule(q, p1, p2, 0.0092), 0.004)
        f = smin(f, sphere(q, p1, 0.0115), 0.004)                                           # middle knuckle
        d = smin(d, f, 0.004)
    t0, t1 = V(0.02, -0.004, 0.04), V(0.055, -0.012, 0.075)
    t2 = t1 + V(0.035, -0.008, 0.02)
    d = smin(d, smin(capsule(q, t0, t1, 0.0105), capsule(q, t1, t2, 0.0098), 0.004), 0.008)  # thumb
    d = smin(d, sphere(q, t1, 0.0118), 0.004)
    return d + 0.0006 * noise3(q, 80, 5)


CHANNEL = (V(0.116, -0.043, 0.0), 0.0225)              # the right hand's grip: a 4.5 cm channel along local z


def hand_right_local(q):
    """The right hand, sculpted in the left's frame (it is mirrored onto the right bones): four
    jointed fingers curled about 200 degrees round the pole's 4.5 cm channel (axis along z, toward
    the thumb), each with ball knuckles and stopping at a different point round it, and a thumb
    whose pad stops 2 cm short of the fingertips: an open C-hook, never a closed ring."""
    c, rc = CHANNEL
    d = box(q, V(0.045, 0.0, 0.0), [0.046, 0.0155, 0.0425], r=0.012)
    d = smin(d, ell(q, V(0.006, 0.0, 0.0), [0.016, 0.017, 0.035]), 0.01)
    rr = rc + 0.0105                                    # the fingers' centreline round the channel
    # (z at the knuckle, how far round it curls in degrees, fan in degrees, finger radius)
    for z, wrap, fan, rf in ((0.031, 198, 5, 0.0094), (0.0105, 214, 1.5, 0.0097), (-0.0105, 205, -2, 0.0095), (-0.031, 183, -6, 0.0088)):
        k0 = V(0.093, 0.002, z)
        d = smin(d, sphere(q, k0, 0.0122), 0.004)                                     # ball knuckle on the palm
        a0 = np.degrees(np.arctan2(k0[1] - c[1], k0[0] - c[0]))
        # joints spaced along the curl: 4.2, 2.9 and 2.3 cm segments, the tip a little short of `wrap`
        angs = np.radians(a0 - np.array([0, 0.48, 0.79, 1.0]) * wrap)
        pts = [V(c[0] + rr * np.cos(t), c[1] + rr * np.sin(t), z + np.tan(np.radians(fan)) * 0.06 * k) for k, t in enumerate(angs)]
        pts[0] = k0
        for i in range(3):
            d = smin(d, capsule(q, pts[i], pts[i + 1], rf * (1 - 0.06 * i)), 0.003)
        for i, rk in ((1, 0.0112), (2, 0.0102)):
            d = smin(d, sphere(q, pts[i], rk), 0.0025)                                 # knuckle balls
        d = smin(d, sphere(q, pts[3], rf * 0.92), 0.002)                              # a blunt fingertip
    # the thumb: from the heel of the palm toward the open side of the curl, its pad stopping short
    # of the fingertips, so the hand is an open C round the channel (never a closed ring)
    t0, t1 = V(0.02, -0.006, 0.042), V(0.058, -0.03, 0.046)
    t2 = c + V(rr * np.cos(np.radians(-168)), rr * np.sin(np.radians(-168)), 0.028)
    d = smin(d, smin(capsule(q, t0, t1, 0.0108), capsule(q, t1, t2, 0.0098), 0.004), 0.008)
    d = smin(d, sphere(q, t1, 0.0122), 0.003)
    d = smin(d, ell(q, t2 + V(0.002, -0.002, -0.004), [0.011, 0.0095, 0.012]), 0.003)    # the pad
    d = smax(d, -(np.hypot(q[:, 0] - c[0], q[:, 1] - c[1]) - rc), 0.002)                # keep the channel clear
    return d + 0.0006 * noise3(q, 80, 6)


# ---- legs and boots ---------------------------------------------------------------------------------
def shin_kink(y, kink):
    """The shaft's forward offset (m) at y metres down the shin for a `kink` degree bend at 45%."""
    t = np.clip(y / 0.41, 0, 1)
    tent = np.minimum(t / 0.45, (1 - t) / 0.55)
    return np.tan(np.radians(kink)) * 0.41 * 0.45 * 0.55 / 0.5 * np.clip(tent, 0, 1) ** 1.15


def shin_local(q, kink=0.0):
    """Fused shin in the Leg bone's frame (y down the leg): 5.5 x 3.0 cm with a groove, an 8 cm
    knee knob on top and the ankle knobs at the foot. `kink` bends the shaft forward at mid-shin
    (the joints stay where they are)."""
    y0 = -q[:, 1]
    q0 = q
    q = q.copy()
    q[:, 2] = q[:, 2] - shin_kink(y0, kink)
    y = -q[:, 1]
    t = np.clip(y / 0.41, 0, 1)
    rx = 0.0275 * (1 - 0.12 * np.sin(np.pi * t) + 0.1 * smoothstep(0.75, 1, t))
    rz = 0.015 * (1 + 0.15 * smoothstep(0.0, 0.15, 1 - t))
    shaft = (np.sqrt((q[:, 0] / rx) ** 2 + (q[:, 2] / rz) ** 2) - 1) * np.minimum(rx, rz)
    shaft = smax(shaft, smax(-y + 0.02, y - 0.4, 0.01), 0.01)
    groove = np.hypot(q[:, 0] - 0.002, np.abs(q[:, 2]) - rz) - 0.003
    shaft = smax(shaft, -groove, 0.002)
    d = smin(shaft, ell(q0, V(0, -0.005, 0.006), [0.04, 0.036, 0.038]), 0.014)           # knee knob
    d = smin(d, ell(q0, V(0, -0.395, 0), [0.034, 0.018, 0.024]), 0.01)                  # ankle knobs
    return d


def shin_binding(rig):
    """Twine bound round the right shin's kink, where it cracked: three and a half turns and a
    knot with two short tails (in the left Leg frame; mirrored onto the right)."""
    ms = []
    n = 29
    th = np.linspace(0, 2 * np.pi * 3.5, n)
    yy = 0.16 + 0.03 * th / th[-1]
    t = yy / 0.41
    rx = 0.0275 * (1 - 0.12 * np.sin(np.pi * t)) + 0.0035
    rz = 0.015 + 0.0035
    pts = np.stack([rx * np.cos(th), -yy, rz * np.sin(th) + shin_kink(yy, SHIN_KINK)], 1)
    ms.append(tube_mesh(pts, 0.0032, seg=4))
    k = V(rx[-1] * 0.6, -0.19, rz + shin_kink(0.19, SHIN_KINK) + 0.002)
    ms.append(tube_mesh([k + V(-0.004, 0.002, 0), k + V(0.004, -0.002, 0.002)], 0.0048, seg=5))
    for d in (V(0.006, -0.022, 0.008), V(-0.004, -0.026, 0.006)):
        ms.append(tube_mesh([k, k + d * 0.5, k + d], [0.003, 0.0026, 0.0014], seg=4))
    pos, tris, nrm = join_meshes(ms)
    b = rig.i["LeftLeg"]
    return rig.J[b] + pos @ rig.W[b].T, tris, nrm @ rig.W[b].T


SHIN_KINK = 5.5


def femur_end_local(q):
    return smin(capsule(q, V(0, -0.33, 0), V(0, -0.2, 0), 0.02), ell(q, V(0, -0.39, -0.004), [0.034, 0.024, 0.028]), 0.01)


def boot_local(q, right=False):
    """A cracked farm boot in the Foot bone's frame (origin at the ankle): 0.30 long, 0.12 wide,
    0.16 tall, a 3 cm sole and a bulbous toe cap. The shin drops into the open top."""
    y0 = -0.09                                                       # the floor
    sole = box(q, V(0, y0 + 0.016, 0.08), [0.058, 0.015, 0.155], r=0.012)
    sole = smax(sole, ell(q, V(0, y0, 0.07), [0.064, 0.2, 0.172]), 0.01)                # rounded toe and heel
    upper = ell(q, V(0, y0 + 0.07, -0.005), [0.052, 0.07, 0.062])                        # heel and ankle
    upper = smin(upper, sd_round_cone(q, V(0, y0 + 0.075, 0.0), V(0, y0 + 0.055, 0.13), 0.048, 0.045), 0.03)   # vamp
    upper = smin(upper, ell(q, V(0.002, y0 + 0.058, 0.165), [0.054, 0.046, 0.068]), 0.03)    # toe cap
    upper = smin(upper, capsule(q, V(0, y0 + 0.08, -0.01), V(0, y0 + 0.155, -0.012), 0.047), 0.02)   # the shaft
    upper = smax(upper, -capsule(q, V(0, y0 + 0.09, -0.006), V(0, y0 + 0.2, -0.012), 0.034), 0.006)  # open top
    d = smin(upper, sole, 0.006)
    # cracks across the toe and the shaft
    for c, R in ((V(0.03, y0 + 0.085, 0.15), rot([0, 1, 1], 40)), (V(-0.035, y0 + 0.12, 0.03), rot([1, 0, 1], 70))):
        d = smax(d, -box(q, c, [0.022, 0.0018, 0.02], R, r=0.0005), 0.002)
    if right:
        # the right sole's front has come away (it is its own piece on ToeBase): leave a dark gap
        d = smax(d, -box(q, V(0, y0 + 0.022, 0.2), [0.08, 0.009, 0.075], r=0.004), 0.004)
    return d + 0.0012 * noise3(q, 35, 31)


def boot_colour(pos, nrm):
    y = pos[:, 1]
    c = BOOT * (1 + 0.08 * noise3(pos, 25, 3))[:, None]
    mud = smoothstep(0.075, 0.05, y + 0.012 * noise3(pos, 18, 4))
    c = mix(c, MUD, mud)
    tide = smoothstep(0.006, 0.0, np.abs(y - 0.072 - 0.012 * noise3(pos, 18, 4))) * 0.7
    c = mix(c, hexcol("#8F8270"), tide)
    sole = y < 0.032
    c[sole] = mix(c[sole], hexcol("#1E1714"), 0.5)
    return c


def sole_flap_local(q):
    """The right boot's loose sole front, in the ToeBase frame (origin at the ball of the foot)."""
    y0 = -0.035
    d = box(q, V(0, y0 + 0.016, 0.04), [0.058, 0.015, 0.06], r=0.01)
    d = smax(d, ell(q, V(0, y0, -0.01), [0.064, 0.2, 0.1]), 0.01)
    return d + 0.001 * noise3(q, 40, 9)


def laces(rig, side="Left"):
    """Twine laces zigzagging up the instep, with metal eyelets."""
    J = rig.J[rig.i[side + "Foot"]]
    ms, eyes = [], []
    for k in range(4):
        y = 0.02 + k * 0.022
        z = 0.085 - k * 0.022
        a, b = J + V(-0.026, y, z), J + V(0.026, y + 0.008, z - 0.012)
        ms.append(tube_mesh([a, (a + b) / 2 + V(0, 0.004, 0.006), b], 0.003, seg=4))
        for e in (a, b):
            eyes.append(e)
    ms.append(tube_mesh([J + V(-0.02, 0.1, 0.02), J + V(-0.035, 0.08, 0.05), J + V(-0.04, 0.05, 0.07)], [0.003, 0.003, 0.0025], seg=4))
    return join_meshes(ms), eyes


# ---- the Hearth-end ---------------------------------------------------------------------------------
CUP = V(0, 1.12, 0.055)
WICK = V(0, 1.17, 0.055)


def cup_f(p):
    d = np.hypot(np.maximum(np.hypot(p[:, 0] - CUP[0], p[:, 2] - CUP[2]) - 0.03, 0), 0) - 0.0
    rho = np.hypot(p[:, 0] - CUP[0], p[:, 2] - CUP[2])
    h = p[:, 1] - CUP[1]
    wall = np.maximum(np.abs(rho - 0.0295) - 0.0025, np.abs(h - 0.016) - 0.016)
    base = np.maximum(rho - 0.03, np.abs(h - 0.002) - 0.003)
    rim = torus(p, CUP + V(0, 0.032, 0), 0.0295, 0.0035)
    d = np.minimum(np.minimum(wall, base), rim)
    handle = torus(p, CUP + V(0.04, 0.017, 0), 0.012, 0.0035, axis=(0, 0, 1))
    d = np.minimum(d, smax(handle, -(p[:, 0] - CUP[0] - 0.03), 0.002))
    return d + 0.0006 * noise3(p, 90, 3)


def wax_f(p):
    rho = np.hypot(p[:, 0] - CUP[0], p[:, 2] - CUP[2])
    top = WICK[1] - 0.004 * smoothstep(0.0, 0.02, 0.022 - rho) + 0.002 * noise3(p, 80, 4)       # a little dished, drippy
    d = np.maximum(rho - 0.0255 - 0.002 * noise3(p, 50, 6), np.maximum(p[:, 1] - top, CUP[1] + 0.004 - p[:, 1]))
    drip = capsule(p, CUP + V(0.022, 0.05, 0.012), CUP + V(0.026, 0.03, 0.014), 0.005)
    return smin(d, drip, 0.005)


def flame_f(p):
    """A teardrop 10 cm tall and 6 cm wide standing on the wick (y 1.17 to 1.27), a little crooked."""
    q = p.copy()
    q[:, 0] -= 0.006 * smoothstep(1.2, 1.27, p[:, 1])
    return sd_round_cone(q, WICK + V(0, 0.03, 0), WICK + V(0, 0.098, 0), 0.03, 0.0018) * 0.9


def nest_f(p):
    q = warp_noise(p, 0.01, 22, 41)
    d = ell(q, V(0, 1.117, 0.025), [0.1, 0.03, 0.074])
    d = smax(d, -capsule(p, CUP + V(0, -0.01, 0), CUP + V(0, 0.08, 0), 0.034), 0.006)
    return d * 0.8 + 0.004 * noise3(p, 70, 42)


def straw_colour(pos, nrm):
    return mix(STRAW_DEEP, STRAW, np.clip(0.55 + 0.5 * noise3(pos, 40, 7), 0, 1))


def nest_colour(pos, nrm):
    """The nest's straw, scorched dark round the cup and over its top where the flame sits."""
    c = straw_colour(pos, nrm)
    r = np.hypot(pos[:, 0] - CUP[0], pos[:, 2] - CUP[2])
    top = smoothstep(-0.1, 0.5, nrm[:, 1]) * smoothstep(1.105, 1.13, pos[:, 1])
    near = smoothstep(0.1, 0.04, r)
    w = np.clip(top * (0.5 + 0.5 * near) + 0.6 * near * smoothstep(1.1, 1.13, pos[:, 1]), 0, 1)
    return mix(c, SCORCH, (0.92 * w * (0.85 + 0.25 * noise3(pos, 60, 9)).clip(0, 1))[:, None])


# ---- adding the pieces --------------------------------------------------------------------------------
def mirror_box(lo, hi):
    """A box's mirror image (x -> -x)."""
    return np.minimum(lo * [-1, 1, 1], hi * [-1, 1, 1]), np.maximum(lo * [-1, 1, 1], hi * [-1, 1, 1])


def bb(points, pad):
    P = np.asarray(points, float)
    return P.min(0) - pad, P.max(0) + pad


def hobnails(rig, side):
    an = rig.J[rig.i[side + "Foot"]]
    sx = 1 if side == "Left" else -1
    out = []
    for k in range(5):
        t = k / 4
        z = -0.06 + 0.27 * t
        x = (0.058 - 0.012 * t ** 3) * sx
        for s in (1, -1):
            if s < 0 and k > 3:
                continue
            c = an + V(x * s if s > 0 else -x, -0.074, z)
            out.append(tube_mesh([c - V(0.004 * s * sx, 0, 0), c + V(0.002 * s * sx, 0, 0)], [0.0035, 0.003], seg=4))
    return join_meshes(out)


def add_bones(ch, rig):
    J = lambda n: rig.J[rig.i[n]]  # noqa: E731
    f, lo, hi = neck_beads(rig)
    ch.add("neck", f, lo, hi, 0.0025, bone_colour, "Neck", tris=380)
    ch.add("ribs", ribcage, V(-0.15, 1.08, -0.1), V(0.15, 1.36, 0.14), 0.0028, rib_colour, "Spine2", tris=1480, inside=cage_inside)
    ch.add("clavicle", clavicle, V(0, 1.31, -0.06), V(0.2, 1.38, 0.12), 0.003, bone_colour, "LeftShoulder", tris=90, mirror=True)
    for k in range(4):
        f, lo, hi = lumbar(k)
        ch.add(f"lumbar{k}", f, lo, hi, 0.003, bone_colour, "Spine" if k < 2 else "Spine1", tris=120)
    ch.add("pelvis", pelvis, V(-0.13, 0.84, -0.09), V(0.13, 1.02, 0.08), 0.004, bone_colour, "Hips", tris=320)
    # arms: the fused forearm, a hidden stub of the upper arm's end in the sleeve, the hands
    flo, fhi = bb([J("LeftForeArm"), J("LeftHand")], 0.07)
    ch.add("forearmL", rig.local("LeftForeArm", lambda q: forearm_local(q, thin=0.9)), flo, fhi, 0.0028, bone_colour, "LeftForeArm", tris=380)
    fr = rig.local("LeftForeArm", forearm_local)
    ch.add("forearmR", lambda p: fr(p * [-1, 1, 1]), *mirror_box(flo, fhi), 0.0028, bone_colour, "RightForeArm", tris=390)
    ch.add("humerus", rig.local("LeftArm", humerus_end_local), *bb([J("LeftForeArm"), rig.at("LeftArm", [0.18, 0, 0])], 0.05), 0.004, SMOKE,
           "LeftArm", tris=50, mirror=True)
    lo, hi = bb([J("LeftHand"), rig.at("LeftHand", [0.21, 0, 0])], 0.11)
    ch.add("handL", rig.local("LeftHand", hand_left_local), lo, hi, 0.0022, bone_colour, "LeftHand", tris=640)
    rlo, rhi = np.minimum(lo * [-1, 1, 1], hi * [-1, 1, 1]), np.maximum(lo * [-1, 1, 1], hi * [-1, 1, 1])
    hr = rig.local("LeftHand", hand_right_local)
    ch.add("handR", lambda p: hr(p * [-1, 1, 1]), rlo, rhi, 0.0019, bone_colour, "RightHand", tris=750)
    # legs: fused shins with knee knobs; a hidden stub of the thigh bone's end in the breeches
    slo, shi = J("LeftFoot") - 0.06, J("LeftLeg") + 0.06
    ch.add("shinL", rig.local("LeftLeg", shin_local), slo, shi, 0.004, bone_colour, "LeftLeg", tris=360)
    sr = rig.local("LeftLeg", lambda q: shin_local(q, SHIN_KINK))
    ch.add("shinR", lambda p: sr(p * [-1, 1, 1]), *mirror_box(slo, shi), 0.004, bone_colour, "RightLeg", tris=380)
    m = shin_binding(rig)
    ch.add_mesh("shinbind", (m[0] * [-1, 1, 1], m[1][:, [0, 2, 1]], m[2] * [-1, 1, 1]), HEMP, "RightLeg", pattern="rope")
    ch.add("femur", rig.local("LeftUpLeg", femur_end_local), J("LeftLeg") - [0.05, 0.03, 0.05], J("LeftLeg") + [0.05, 0.25, 0.05], 0.004,
           SMOKE, "LeftUpLeg", tris=50, mirror=True)
    # hidden balls under the cloth: shoulders (on the arms) and bloomers (on the thighs)
    ch.add("shoulderball", lambda p: sphere(p, J("LeftArm"), 0.046), J("LeftArm") - 0.06, J("LeftArm") + 0.06, 0.005, LINING,
           "LeftArm", tris=60, mirror=True)
    ch.add("bloomer", lambda p: sphere(p, J("LeftUpLeg") + V(-0.002, -0.006, 0.0), 0.07), J("LeftUpLeg") - 0.1, J("LeftUpLeg") + 0.1,
           0.006, OAT * 0.92, "LeftUpLeg", tris=80, mirror=True, ao=0)
    # boots: the upper and toe cap on Foot; the right sole's front flaps on ToeBase
    an = J("LeftFoot")
    ch.add("boot", rig.local("LeftFoot", boot_local), an + [-0.08, -0.1, -0.1], an + [0.08, 0.1, 0.26], 0.003, boot_colour, "LeftFoot",
           tris=620)
    rb = rig.local("RightFoot", lambda q: boot_local(q * [-1, 1, 1], True))
    ran = J("RightFoot")
    ch.add("bootR", rb, ran + [-0.08, -0.1, -0.1], ran + [0.08, 0.1, 0.26], 0.003, boot_colour, "RightFoot", tris=620)
    toe = J("RightToeBase")
    open5 = rot([1, 0, 0], 5)                       # sculpted 5 degrees open (+X drops the front)
    flap = rig.local("RightToeBase", lambda q: sole_flap_local((q @ open5) * [-1, 1, 1]))
    ch.add("soleR", flap, toe + [-0.08, -0.06, -0.03], toe + [0.08, 0.03, 0.12], 0.003,
           lambda pos, nrm: hexcol("#1E1714") * (1 + 0.1 * noise3(pos, 30, 2))[:, None], "RightToeBase", tris=150)
    # under the right toe cap: straw and three toe bones, seen when the sole flaps open
    toes = [tube_mesh([toe + V(-0.03 + 0.02 * k, 0.008, -0.01), toe + V(-0.032 + 0.021 * k, 0.004, 0.04)], [0.0065, 0.0055], seg=5)
            for k in range(3)]
    ch.add_mesh("toesR", join_meshes(toes), BONE * 0.9, "RightFoot")
    for side, sx in (("Left", 1), ("Right", -1)):
        m, eyes = laces(rig, "Left")
        pos = m[0] * [sx, 1, 1]
        ch.add_mesh("laces" + side[0], (pos, m[1] if sx > 0 else m[1][:, [0, 2, 1]], m[2] * [sx, 1, 1]), HEMP, side + "Foot", pattern="rope")
        eyelets = join_meshes([tube_mesh([e * [sx, 1, 1] + V(0, -0.0025, 0), e * [sx, 1, 1] + V(0, 0.0025, 0)], 0.0042, seg=4) for e in eyes])
        ch.add_mesh("eyelets" + side[0], eyelets, TIN, side + "Foot", mat="metal")
        ch.add_mesh("hobnails" + side[0], hobnails(rig, side), TIN, side + "Foot", mat="metal")


def add_hearth(ch, rig):
    ch.add("cup", cup_f, CUP - [0.05, 0.01, 0.05], CUP + [0.07, 0.05, 0.05], 0.0018,
           lambda pos, nrm: mix(RUST, TIN, np.clip(0.5 + 0.6 * noise3(pos, 60, 2), 0, 1)), "Spine2", mat="metal", tris=220)
    ch.add("wax", wax_f, CUP - [0.04, 0.0, 0.04], CUP + [0.04, 0.06, 0.04], 0.0018, WAX, "Spine2", tris=160)
    # the top centimetre of the wax glows, as if lit from inside (the flame's channel)
    ch.add("waxtop", lambda p: smax(wax_f(p) - 0.0006, (WICK[1] - 0.01) - p[:, 1], 0.002), CUP + [-0.04, 0.035, -0.04],
           CUP + [0.04, 0.06, 0.04], 0.0016, WAX_LIT, "Spine2", mat="glow", glow="flame", tris=100, ao=0)
    ch.add_mesh("wick", tube_mesh([WICK + V(0, -0.006, 0), WICK + V(0.001, 0.006, 0), WICK + V(0.004, 0.012, 0.001)], [0.0026, 0.0024, 0.002], seg=5),
                HOLE, "Spine2")
    ch.add("flame", flame_f, WICK - [0.05, 0.01, 0.05], WICK + [0.05, 0.12, 0.05], 0.0022,
           lambda pos, nrm: mix(ROOT, FLAME, smoothstep(0.024, 0.04, pos[:, 1] - WICK[1])[:, None] * np.ones((1, 3))), "Flame",
           mat="glow", glow="flame", tris=240, ao=0)
    # wires from the cup's rim to the back of the sternum
    wires = [tube_mesh([CUP + V(0.02 * s, 0.03, 0.02), CUP + V(0.014 * s, 0.05, 0.04), V(0.012 * s, 1.17, 0.093)], 0.0022, seg=4)
             for s in (1, -1)]
    ch.add_mesh("wire", join_meshes(wires), TIN, "Spine2", mat="metal")
    ch.add("nest", nest_f, V(-0.13, 1.06, -0.07), V(0.13, 1.17, 0.12), 0.004, nest_colour, "Spine2", pattern="straw", tris=300)
