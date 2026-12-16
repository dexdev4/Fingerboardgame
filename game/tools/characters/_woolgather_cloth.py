"""Old Woolgather's frieze frock (bible 3.3 rows 5-11): the bodice drum-tight over the belly with
pull wrinkles and a raised spiral darn, the side gussets, the stiff bell of a skirt (front V,
side slits, a notch and rip at the back for the tail, eleven ragged tongues, ticking inside the
hem), the burst sleeves, the cowl capelet, the hood bunched into a hump with four tears and a
saddle dip and its spiral point, the rolled fleece collar and the sack patch on his right hip."""

import numpy as np

from sculpt import (capsule, ell, join_meshes, mix, noise3, normalize, planar_u, rot, sd_round_cone, sheet_mesh, shell, smax, smin,
                    smoothstep, sphere, spline, sweep, tri_wave, tube_mesh)

from characters._woolgather_common import (BELLY_C, BELLY_R, BELT_BACK_Y, BELT_FRONT_Y, CHEST_C, CHEST_R, COWL, FLEECE, FLEECE_DK,
                                           HUMP_C, HUMP_R, PEAT, SACK, SLATE, TICK, UMBER, WORN, V, J, direct)

FROCK_T = 0.013
COLLAR_C = V(0, 1.786, 0.105)
COLLAR_AX = normalize(V(0, 1, 0.42))

# ---- the body under the frock (never drawn above the belt: the frock is its outside) -----------


def torso_body(p):
    d = ell(p, CHEST_C, CHEST_R)
    d = smin(d, ell(p, BELLY_C, BELLY_R), 0.10)
    d = smin(d, ell(p, V(0, 0.98, -0.04), V(0.32, 0.20, 0.27)), 0.08)
    return d


def belt_y(phi):
    """The belt line's height round the body: 0.92 in front rising to 1.06 behind (phi 0 = front)."""
    return BELT_FRONT_Y + (BELT_BACK_Y - BELT_FRONT_Y) * (1 - np.cos(phi)) / 2


def ring_phi(p, zc=0.08):
    return np.arctan2(p[:, 0], p[:, 2] - zc)


# ---- the bodice -----------------------------------------------------------------------------------

# Four pull-wrinkle grooves fanning from each flank across the drum-tight belly: (start, end) in
# (angle from the front in degrees, height).
GROOVES = [((84, 1.40), (34, 1.30)), ((88, 1.30), (30, 1.17)), ((86, 1.20), (36, 1.06)), ((80, 1.11), (46, 0.99))]


def _belly_point(phi_deg, y, off=0.0):
    """A point on the frock's outside at angle phi (0 front, + his left) and height y."""
    a = np.radians(phi_deg)
    dirn = V(np.sin(a), 0, np.cos(a))
    # march out from the belly's axis until the body ends
    for r in np.linspace(0.05, 0.75, 141):
        q = V(0, y, BELLY_C[2]) + dirn * r
        if torso_body(q[None])[0] > 0:
            return q + dirn * (FROCK_T + off)
    return V(0, y, BELLY_C[2]) + dirn * 0.5


def groove_paths():
    paths = []
    for side in (1, -1):
        for k, ((a0, y0), (a1, y1)) in enumerate(GROOVES):
            pts = []
            for t in np.linspace(0, 1, 9):
                a = a0 + (a1 - a0) * t
                y = y0 + (y1 - y0) * t - 0.03 * np.sin(np.pi * t)
                pts.append(_belly_point(a * side, y, -0.004))
            paths.append(np.array(pts))
    return paths


def bodice_field():
    paths = groove_paths()
    segs = [(P[i], P[i + 1], 1 - i / (len(P) - 1)) for P in paths for i in range(len(P) - 1)]

    def f(p):
        D = torso_body(p)
        g = np.zeros(len(p))
        for a, b, w in segs:
            dist = capsule(p, a, b, 0.0)
            g = np.maximum(g, (0.35 + 0.65 * w) * np.exp(-(dist / 0.013) ** 2))
        D = D + 0.007 * g + 0.002 * noise3(p, 22, 31)
        d = shell(D - FROCK_T, FROCK_T - 0.001)
        phi = ring_phi(p)
        d = smax(d, (belt_y(phi) - 0.05) - p[:, 1], 0.004)        # tucked under the skirt's top below the belt
        d = smax(d, p[:, 1] - 1.84, 0.004)                         # the neck opening, under the collar
        return d
    return f


def gusset(pos, top=1.60, w0=0.025, w1=0.06, bottom=0.36):
    """1 inside the darker wedge let into each side seam (5 cm wide at the armpit, 12 at the hem)."""
    phi = ring_phi(pos)
    r = np.hypot(pos[:, 0], pos[:, 2] - 0.08)
    arc = r * np.abs(np.abs(phi) - np.pi / 2)
    w = w0 + (w1 - w0) * smoothstep(top, bottom, pos[:, 1])
    return (arc < w) & (pos[:, 1] < top)


def frock_colour(base):
    def f(pos, nrm, *rest):
        c = base * (0.92 + 0.10 * noise3(pos, 9, 17) + 0.04 * noise3(pos, 31, 5))[:, None]
        g = gusset(pos)
        c = np.where(g[:, None], PEAT * (0.95 + 0.08 * noise3(pos, 20, 2))[:, None], c)
        return c
    return f


def frock_wear(pos, nrm, *rest):
    """Threadbare wear W: the stretched belly front, the shoulders, toward the hem."""
    belly = np.exp(-(((pos[:, 0] + 0.04) / 0.22) ** 2 + ((pos[:, 1] - 1.18) / 0.20) ** 2)) * smoothstep(0.25, 0.45, pos[:, 2])
    shoulders = smoothstep(1.62, 1.78, pos[:, 1])
    return np.clip(0.25 + 0.75 * belly + 0.4 * shoulders + 0.1 * noise3(pos, 6, 4), 0, 1)


def inside_bodice(pos, nrm):
    """The frock's inner face (plain peat): the normal points back toward the body."""
    q = pos - V(0, pos[:, 1].mean() * 0 + 0, 0)
    radial = normalize(np.stack([q[:, 0], np.zeros(len(q)), q[:, 2] - 0.06], 1))
    return np.sum(nrm * radial, 1) < -0.2


def add_bodice(ch, rig):
    f = bodice_field()

    def skin(pos):
        belly = np.exp(-((pos[:, 0] / 0.30) ** 2 + ((pos[:, 1] - 1.12) / 0.22) ** 2)) * smoothstep(0.18, 0.42, pos[:, 2])
        rest = 1 - belly
        return direct(rig, pos, [("Hips", rest * smoothstep(1.06, 0.92, pos[:, 1])),
                                 ("Spine", rest * smoothstep(0.92, 1.12, pos[:, 1]) * smoothstep(1.42, 1.24, pos[:, 1])),
                                 ("Spine1", rest * smoothstep(1.22, 1.40, pos[:, 1]) * smoothstep(1.66, 1.48, pos[:, 1])),
                                 ("Spine2", rest * smoothstep(1.46, 1.62, pos[:, 1])),
                                 ("Belly", belly)])

    def colour(pos, nrm):
        c = frock_colour(UMBER)(pos, nrm)
        return np.where(inside_bodice(pos, nrm)[:, None], PEAT, c)

    def pattern(pos, nrm):
        return np.where(inside_bodice(pos, nrm) | gusset(pos), "peat", "frock")
    ch.add("bodice", f, V(-0.48, 0.80, -0.42), V(0.48, 1.88, 0.62), 0.0055, colour, skin, pattern=pattern, alpha=frock_wear, tris=1700)


def add_darn(ch, rig):
    """One raised spiral darn on the belly front: a 1.2 cm cord at 3.5 cm pitch, three turns, 0.21 across."""
    c = _belly_point(-9, 1.10)
    n = normalize(c - V(0, 1.10, BELLY_C[2]))
    u = normalize(np.cross(V(0, 1, 0), n))
    v = np.cross(n, u)
    pts = []
    for t in np.linspace(0, 3 * 2 * np.pi, 46):
        r = 0.006 + 0.035 * t / (2 * np.pi)
        q = c + u * r * np.cos(t) + v * r * np.sin(t)
        # settle each point onto the frock's outside
        a = np.degrees(np.arctan2(q[0], q[2] - BELLY_C[2]))
        pts.append(_belly_point(a, q[1], 0.002))
    ch.add_mesh("darn", tube_mesh(np.array(pts), 0.0062, seg=5), TICK, ["Belly", "Spine"], pattern="frock", alpha=0.15)


# ---- the skirt: a stiff bell of cloth, as a two-sided sheet -------------------------------------

# Eleven ragged tongues: (angle from the front in degrees, + his left; half-width degrees; length m)
TONGUES = [(48, 12, 0.10), (74, 11, 0.15), (-44, 9, 0.09), (-63, 9, 0.19), (-81, 7, 0.12),
           (106, 10, 0.12), (131, 11, 0.18), (158, 13, 0.24), (-108, 10, 0.14), (-134, 11, 0.17), (-159, 12, 0.23)]
FRONT_TONGUE, REAR_TONGUE = 3, 9          # the right front and right rear tongues carry the bell clusters
V_APEX, V_HALF = 0.67, 0.29              # the front V: apex height, half-width at the hem
SLIT = 0.30                               # the side seams split this far up from the hem
TOP_RING = (0.083, 0.36, 0.393)           # (z centre, x radius, z radius) at the belt
HEM_RING = (0.05, 0.45, 0.48)
Y_LOW = 0.10


def hem_base(phi_deg):
    a = np.abs(phi_deg)
    return np.interp(a, [0, 36, 90, 150, 180], [0.52, 0.52, 0.37, 0.355, 0.37])


def hem_y(phi_deg):
    y = hem_base(phi_deg)
    drop = np.zeros_like(y)
    for c, w, L in TONGUES:
        t = np.abs(phi_deg - c) / w
        prof = np.clip(1 - t ** 1.7, 0, None) ** 0.75
        drop = np.maximum(drop, L * prof)
    rag = 0.012 * np.sin(np.radians(phi_deg) * 37 + 1.3) + 0.008 * np.sin(np.radians(phi_deg) * 83)
    return y - drop + rag


def skirt_point(phi, y):
    """The skirt's mid-surface at angle phi (radians) and height y."""
    yt = belt_y(phi)
    tau = np.clip((yt - y) / (yt - 0.36), 0, 1.4)
    bell = np.where(tau < 1, 1 - (1 - np.minimum(tau, 1)) ** 2.2, 1 + 0.06 * (tau - 1))
    zc = TOP_RING[0] + (HEM_RING[0] - TOP_RING[0]) * bell
    rx = TOP_RING[1] + (HEM_RING[1] - TOP_RING[1]) * bell
    rz = TOP_RING[2] + (HEM_RING[2] - TOP_RING[2]) * bell
    # the back sits a little fuller over the rump; hand-made unevenness
    rz = rz + 0.02 * smoothstep(0.3, -0.8, np.cos(phi)) * np.minimum(tau, 1)
    wob = 0.008 * np.sin(phi * 9 + 0.7) * np.minimum(tau, 1) + 0.006 * np.sin(phi * 5 - y * 7)
    return np.stack([(rx + wob) * np.sin(phi), y, zc + (rz + wob) * np.cos(phi)], -1)


def skirt_grid(nu=150, nv=70):
    phi = np.linspace(-np.pi, np.pi, nu)
    t = np.linspace(0, 1, nv)
    PH, T = np.meshgrid(phi, t, indexing="ij")
    top = belt_y(PH) + 0.035
    Y = top + (Y_LOW - top) * T
    G = skirt_point(PH, Y)
    return G, PH, Y


def skirt_open(phi, y):
    """True where the skirt has no cloth (cells): below the hem, the front V, the side slits, the
    notch and rip at the back."""
    deg = np.degrees(phi)
    x = skirt_point(phi, y)[..., 0]
    out = y < hem_y(deg)
    # the front V (an inverted V: apex at 0.67, 0.58 wide at the hem)
    front = np.abs(deg) < 60
    out |= front & (y < V_APEX) & (np.abs(x) < V_HALF * (V_APEX - y) / (V_APEX - 0.52))
    # side slits up from the hem, opening toward it
    for s in (1, -1):
        hs = hem_base(np.full_like(deg, 90.0))
        r = np.hypot(skirt_point(phi, y)[..., 0], skirt_point(phi, y)[..., 2] - 0.06)
        arc = r * np.abs(phi - s * np.pi / 2)
        w = 0.035 * np.clip((hs + SLIT - y) / SLIT, 0, 1.2)
        out |= (arc < w) & (y < hs + SLIT)
    # the back: a notch 0.22 wide x 0.20 tall round the tail root, then a rip 0.28 wide at the hem
    back = np.abs(deg) > 120
    top = belt_y(phi) + 0.04
    notch = (y > top - 0.20 - 0.11 * 0) & (np.abs(x) < 0.11 * np.sqrt(np.clip(1 - ((top - 0.20 - y).clip(0) / 0.06) ** 2, 0, 1)))
    notch = notch | ((y > top - 0.20) & (np.abs(x) < 0.11))
    rip_w = np.interp(y, [0.14, 0.86], [0.14, 0.04]) + 0.012 * np.sin(y * 60)
    out |= back & (notch | ((y < top - 0.18) & (np.abs(x) < rip_w)))
    return out


def add_skirt(ch, rig):
    G, PH, Y = skirt_grid()
    nu, nv = G.shape[:2]
    cPH, cY = (PH[:-1, :-1] + PH[1:, 1:]) / 2, (Y[:-1, :-1] + Y[1:, 1:]) / 2
    keep_mask = ~skirt_open(cPH, cY)
    mesh = sheet_mesh(G, FROCK_T, keep=lambda u, v: keep_mask.reshape(-1), tris=2400)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))

    def at(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return PH[i, j], Y[i, j]

    def above_hem(p):
        ph, y = at(p)
        return p[:, 1] - hem_y(np.degrees(ph))

    # side +1 is the face dG/du x dG/dv points to: u runs round toward his left, v runs down, so
    # (left) x (down) points outward at the front: the outside.
    def lining(p, n, sd):
        return (sd < 0) & (above_hem(p) < 0.10)

    def colour(p, n, sd):
        c = frock_colour(UMBER)(p, n)
        c = mix(c, PEAT, 0.55 * smoothstep(0.55, 0.15, p[:, 1]))          # fading to peat toward the hem
        c = np.where((sd < 0)[:, None], PEAT * (0.9 + 0.1 * noise3(p, 12, 3))[:, None], c)
        return np.where(lining(p, n, sd)[:, None], TICK, c)

    def pattern(p, n, sd):
        return np.where(lining(p, n, sd), "lining", np.where((sd < 0) | gusset(p), "peat", "frock"))

    def wear(p, n, sd):
        return np.clip(0.3 + 0.7 * smoothstep(0.75, 0.25, p[:, 1]) + 0.1 * noise3(p, 7, 9), 0, 1)

    def skin(p):
        ph, y = at(p)
        deg = np.degrees(ph)
        top = belt_y(ph)
        w = smoothstep(top - 0.02, top - 0.42, p[:, 1])                   # 0 at the belt to 1 at the hem
        bel = smoothstep(55, 25, np.abs(deg)) * (1 - w)
        front = smoothstep(100, 84, np.abs(deg))
        thigh = (0.42 * front + 0.22 * (1 - front)) * smoothstep(0.80, 0.45, p[:, 1]) * w
        left = smoothstep(-0.12, 0.12, p[:, 0])
        cloth = w * (1 - thigh / np.maximum(w, 1e-6) * (w > 0))
        cloth = np.clip(w - thigh, 0, 1)
        return direct(rig, p, [("Hips", (1 - w) - bel), ("Belly", bel), ("Skirt", cloth * (1 - front)), ("SkirtFront", cloth * front),
                               ("LeftUpLeg", thigh * left), ("RightUpLeg", thigh * (1 - left))])

    ch.add_mesh("skirt", mesh, colour, skin, pattern=pattern, alpha=wear, clamp=lambda p, n, sd: p[:, 1] < 0.55,
                puv=lambda p, n, sd: planar_u(p, V(0, 0, 0), V(1, 0, 0.0)))
    return dict(G=G, PH=PH, Y=Y, at=at, skin=skin)


# ---- burst sleeves --------------------------------------------------------------------------------


def _sleeve_paint(local, Wa, side, seed):
    def inside(pos, nrm):
        q = local(pos)
        radial = normalize(np.stack([np.zeros(len(q)), q[:, 1], q[:, 2]], 1) * V(side, 1, 1)) @ Wa.T
        return np.sum(nrm * radial, 1) < -0.2

    def colour(pos, nrm):
        c = UMBER * (0.92 + 0.1 * noise3(pos, 10, seed))[:, None]
        return np.where(inside(pos, nrm)[:, None], PEAT, c)

    def pattern(pos, nrm):
        return np.where(inside(pos, nrm), "peat", "frock")
    return colour, pattern


def add_sleeves(ch, rig):
    for s, side in (("Left", 1), ("Right", -1)):
        Ja, Wa = J(rig, s + "Arm"), rig.W[rig.i[s + "Arm"]]
        seed = 3 if side > 0 else 7

        def local(p, Ja=Ja, Wa=Wa, side=side):
            q = (p - Ja) @ Wa
            return q * V(side, 1, 1)

        def end_x(th, seed=seed):
            zig = 0.03 * (tri_wave(th * 7 / (2 * np.pi) + 0.15 * np.sin(th * 3 + seed)) * 2 - 1)
            back = np.exp(-((np.angle(np.exp(1j * (th + np.pi / 2))) / 0.32) ** 2))      # th = -pi/2: the back (-z)
            return 0.40 + zig + 0.18 * back

        def f(p, local=local, end_x=end_x):
            q = local(p)
            rho = np.hypot(q[:, 1], q[:, 2])
            th = np.arctan2(q[:, 2], q[:, 1])
            r = 0.122 + 0.02 * np.clip(q[:, 0] / 0.40, 0, 1.3) + 0.004 * np.sin(th * 5 + q[:, 0] * 20)
            d = shell((rho - r) * 0.95, 0.012)
            d = smax(d, -0.01 - q[:, 0], 0.004)
            d = smax(d, q[:, 0] - end_x(th), 0.004)
            return d

        colour, pattern = _sleeve_paint(local, Wa, side, seed)

        def skin(pos, local=local, s=s):
            q = local(pos)
            t = smoothstep(-0.03, 0.17, q[:, 0])
            return direct(rig, pos, [("Spine2", (1 - t) * 0.5), (s + "Shoulder", (1 - t) * 0.5), (s + "Arm", t)])

        ends = [Ja + Wa @ V(x * side, y, z) for x in (-0.08, 0.66) for y in (-0.2, 0.2) for z in (-0.2, 0.2)]
        ch.add(f"sleeve{s}", f, np.min(ends, 0), np.max(ends, 0), 0.005, colour, skin, pattern=pattern,
               alpha=lambda pos: 0.55 + 0.3 * noise3(pos, 8, 2), tris=600)


# ---- the cowl capelet, the hood hump and its spiral point, the fleece collar -------------------------


def shoulder_hull(rig):
    parts = []
    for s, side in (("Left", 1), ("Right", -1)):
        Ja = J(rig, s + "Arm")
        parts.append((V(0.30 * side, 1.69, 0.0), Ja - V(0, 0.06, 0), rig.at(s + "Arm", [0.22 * side, 0, 0])))

    def f(p):
        d = ell(p, CHEST_C + V(0, 0.0, 0.0), CHEST_R + V(0.01, 0.012, 0.012))
        for sm, Ja, a2 in parts:
            d = smin(d, ell(p, sm, V(0.15, 0.115, 0.15)), 0.07)
            d = smin(d, sphere(p, Ja, 0.11), 0.06)
            d = smin(d, sd_round_cone(p, Ja, a2, 0.11, 0.14), 0.04)
        return d
    return f


def curtain(f, drop=0.36, n=19, flare=0.16, axis=V(0, 0, 0.02)):
    """The shape f with cloth falling down from it: inside wherever f is inside within `drop`
    metres above (a cape hangs from the widest line of what it covers), flaring out a little."""
    def g(p):
        d = f(p)
        rad = p - axis
        rad[:, 1] = 0
        rad = normalize(rad)
        for k in range(1, n):
            dy = drop * k / (n - 1)
            d = np.minimum(d, f(p + V(0, dy, 0) - rad * (flare * dy)))
        return d
    return g


def under_collar(p):
    """Positive above the plane through the fleece collar's middle, inside its ring (the
    capelet's neckline ends under the collar)."""
    q = p - COLLAR_C
    h = q @ COLLAR_AX
    rho = np.linalg.norm(q - h[:, None] * COLLAR_AX, axis=1)
    return smin(h + 0.012, 0.21 - rho, 0.03)


def add_capelet(ch, rig):
    hull = curtain(shoulder_hull(rig), flare=0.09)

    def edge(p):
        a = np.arctan2(p[:, 0], p[:, 2] - 0.02)
        rag = 0.03 * (tri_wave(a * 11 / (2 * np.pi) + 0.25 * noise3(p, 6, 3)) * 2 - 1) + 0.012 * noise3(p, 20, 4)
        return 1.50 + 0.03 * np.cos(a) ** 2 + rag

    def f(p):
        a = np.arctan2(p[:, 0], p[:, 2] - 0.02)
        folds = 0.006 * np.sin(a * 13 + 0.7 * noise3(p, 4, 2)) * smoothstep(1.72, 1.56, p[:, 1])
        D = hull(p) + folds + 0.003 * noise3(p, 14, 9)
        d = shell(D - 0.022, 0.014)
        d = smax(d, edge(p) - p[:, 1], 0.004)
        d = smax(d, under_collar(p), 0.008)
        return d

    arms = [(s, J(rig, s + "Arm"), rig.W[rig.i[s + "Arm"]], side) for s, side in (("Left", 1), ("Right", -1))]

    def skin(pos):
        tab = []
        rest = np.ones(len(pos))
        for s, Ja, Wa, side in arms:
            q = ((pos - Ja) @ Wa) * V(side, 1, 1)
            # cloth over and outside the arm follows it: Spine2 at the top, the arm over the lower part
            t = smoothstep(-0.10, 0.12, q[:, 0]) * smoothstep(0.34, 0.20, np.hypot(q[:, 1], q[:, 2]))
            t = t * smoothstep(0.18, 0.34, np.abs(pos[:, 0]))
            tab += [(s + "Arm", t * 0.8), (s + "Shoulder", t * 0.2)]
            rest = rest - t
        tab.append(("Spine2", np.clip(rest, 0.05, 1)))
        return direct(rig, pos, tab)

    def colour(pos, nrm):
        c = COWL * (0.92 + 0.1 * noise3(pos, 9, 12))[:, None]
        inside = np.sum(nrm * normalize((pos - V(0, 1.62, 0.02)) * V(1, 0.3, 1)), 1) < -0.2
        return np.where(inside[:, None], PEAT, c)
    ch.add("capelet", f, V(-0.72, 1.40, -0.42), V(0.72, 2.0, 0.42), 0.005, colour, skin, pattern="cowl", tris=1100)


# the four scruff spikes come through tears along the hump's top: (z, y) of each tear's middle
TEARS = [(-0.005, 1.905), (-0.085, 1.925), (-0.375, 1.89), (-0.445, 1.80)]
SADDLE = V(0, 1.895, -0.23)


def hump_field():
    def f(p):
        d = ell(p, HUMP_C, HUMP_R)
        d = smin(d, ell(p, HUMP_C + V(0, -0.08, 0.10), V(0.27, 0.14, 0.20)), 0.06)     # bunched down onto the shoulders
        # bunched folds: rolls round the hump
        roll = 0.012 * np.sin((p[:, 2] - HUMP_C[2]) * 34 + 0.8 * noise3(p, 5, 3)) + 0.008 * np.sin(np.arctan2(p[:, 0], p[:, 1] - 1.6) * 7)
        d = d + roll + 0.005 * noise3(p, 16, 4)
        # the saddle dip between the second and third spikes
        d = smax(d, -ell(p, SADDLE + V(0, 0.07, 0), V(0.20, 0.075, 0.17)), 0.04)
        return d
    return f


def tear_field(p):
    d = np.full(len(p), 1.0)
    for z, y in TEARS:
        d = np.minimum(d, ell(p, V(0, y + 0.01, z), V(0.03, 0.035, 0.05)))
    return d


def add_hood(ch, rig):
    base = hump_field()

    def f(p):
        d = base(p)
        return smax(d, -tear_field(p), 0.008)

    def lips(pos):
        return tear_field(pos) < 0.02

    def colour(pos, nrm):
        c = COWL * (0.9 + 0.12 * noise3(pos, 8, 21))[:, None]
        return np.where(lips(pos)[:, None], TICK, c)
    lo, hi = HUMP_C - HUMP_R - V(0.05, 0.16, 0.05), HUMP_C + HUMP_R + V(0.05, 0.05, 0.16)
    ch.add("hood", f, lo, hi, 0.0045, colour, "Spine2", pattern=lambda pos: np.where(lips(pos), "lining", "cowl"),
           puv=lambda pos: planar_u(pos, V(0, 0, 0), V(0, 0.3, 1.0)), tris=800, inside=tear_field)

    # the hood's point hangs 0.45 down his back and twists into a 1.5-turn spiral 0.10 across (his curl)
    top = V(0, 1.66, -0.40)
    ctrl = [top + V(0, 0.02, 0.03), top, V(0.004, 1.50, -0.385), V(0.01, 1.36, -0.375), V(0.008, 1.27, -0.38)]
    c = V(0.008, 1.225, -0.425)
    spiral = []
    for t in np.linspace(0, 1, 16)[1:]:
        a = np.radians(0 + 540 * t)                     # starts below the centre's front, curls back and up
        r = 0.05 * (1 - 0.68 * t)
        spiral.append(c + V(0, -r * np.cos(a), r * np.sin(a)) + V(0, 0, 0.0))
    P, (rad, flat) = spline(ctrl + spiral, 0.003, [[0.08, 0.075, 0.055, 0.042, 0.034] + list(np.linspace(0.03, 0.014, len(spiral))),
                                                  [0.5, 0.5, 0.55, 0.6, 0.7] + [0.85] * len(spiral)])
    U = normalize(np.cross(np.gradient(P, axis=0), V(1, 0, 0)))
    tube = sweep(P, U, rad * flat, rad)

    def skin(pos):
        t = smoothstep(1.62, 1.50, pos[:, 1])
        return direct(rig, pos, [("Spine2", 1 - t), ("HoodPoint", t)])
    ch.add("hoodpoint", lambda p: tube(p) + 0.002 * noise3(p, 30, 2), V(-0.09, 1.10, -0.53), V(0.09, 1.78, -0.29), 0.0035,
           lambda pos, nrm: COWL * (0.92 + 0.1 * noise3(pos, 12, 2))[:, None], skin, pattern="cowl", tris=400)


def add_collar(ch, rig):
    def f(p):
        q = p - COLLAR_C
        h = q @ COLLAR_AX
        rho = np.linalg.norm(q - h[:, None] * COLLAR_AX, axis=1)
        a = np.arctan2(q[:, 0], q[:, 2])
        R = 0.17 + 0.008 * np.sin(a * 5 + 1)
        tube_r = 0.07 + 0.012 * np.sin(a * 11 + 0.5 * np.sin(a * 3)) + 0.008 * np.cos(a * 7)
        d = np.hypot(rho - R, h * 1.05) - tube_r
        return d * 0.9 + 0.009 * noise3(p, 26, 5) + 0.006 * noise3(p, 55, 6)

    def colour(pos, nrm):
        k = noise3(pos, 26, 5) * 0.5 + noise3(pos, 55, 6) * 0.5
        return mix(FLEECE, FLEECE_DK, smoothstep(-0.1, 0.6, k)) * (0.97 + 0.05 * noise3(pos, 80, 1))[:, None]
    ch.add("collar", f, COLLAR_C - V(0.30, 0.20, 0.30), COLLAR_C + V(0.30, 0.16, 0.30), 0.004, colour,
           lambda pos: direct(rig, pos, [("Spine2", 0.8), ("Neck", 0.2 * smoothstep(1.76, 1.86, pos[:, 1]))]), pattern="fleece", tris=850)


# ---- the sack patch on the right hip ---------------------------------------------------------------


def add_sack(ch, rig, sk):
    """A grain-sack patch 26 x 30 cm on his right hip, itself re-patched, one corner curling."""
    phi0, y0 = np.radians(-110), 0.78
    nu, nv = 22, 24
    U, Vv = np.meshgrid(np.linspace(-1, 1, nu), np.linspace(-1, 1, nv), indexing="ij")
    r_mid = np.hypot(*(skirt_point(np.array(phi0), np.array(y0))[[0, 2]] - V(0, 0, 0.06)[[0, 2]]))
    PH = phi0 + U * 0.13 / r_mid + 0.01 * Vv
    Y = y0 + Vv * 0.15 + 0.008 * U
    G = skirt_point(PH, Y)
    out = normalize(np.stack([np.sin(PH), np.zeros_like(PH), np.cos(PH)], -1))
    curl = smoothstep(0.35, 1.0, (U + Vv) / 2) ** 2                       # the bottom-front corner lifts and curls
    curl = smoothstep(0.4, 1.0, (U - Vv) / 2) ** 2
    G = G + out * (0.010 + 0.05 * curl)[..., None] + V(0, 1, 0) * (0.03 * curl)[..., None]
    mesh = sheet_mesh(G, 0.006, tris=340)
    from scipy.spatial import cKDTree
    tree = cKDTree(G.reshape(-1, 3))

    def uv(p):
        _, k = tree.query(p)
        i, j = np.unravel_index(k, (nu, nv))
        return U[i, j], Vv[i, j]

    def colour(p, n, sd):
        u, v = uv(p)
        c = SACK * (0.92 + 0.1 * noise3(p, 30, 3))[:, None]
        repatch = (np.abs(u + 0.25) < 0.38) & (np.abs(v - 0.3) < 0.34)
        c = np.where(repatch[:, None], mix(SACK, TICK, 0.35), c)
        ring = (np.maximum(np.abs(u), np.abs(v)) > 0.86)
        stitch = ring & (np.sin((u + v) * 22) > 0.2)
        c = np.where(stitch[:, None], TICK * 1.08, c)
        return np.where((sd < 0)[:, None], PEAT, c)

    def skin(p):
        return direct(rig, p, [("Skirt", 0.55), ("Hips", 0.25), ("RightUpLeg", 0.2 * smoothstep(0.8, 0.6, p[:, 1]))])
    ch.add_mesh("sack", mesh, colour, skin, pattern="sack")


_ = (join_meshes, rot, SLATE, WORN, sphere)
